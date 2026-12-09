// The SHAPE of a clarify card: how many choices it offers, whether the four directions are present, and whether the
// recommended one is first. It says nothing about whether an option is any good.
//
// WHY THIS EXISTS. The fleet's rule (docs/clarify-juggling-design-2026-11-24.md, section 1) is that a card ends a
// piece of work with four directions in a closed vocabulary - `Finish:`, `Deeper:`, `Route:`, `Ask:` - recommended
// first. Prose cannot be counted, so the panel parses the labels it receives into a field and counts it. This module
// is that parse: a pure classifier, no DOM, no clock, no store.
//
// WHAT IT MUST NEVER DO. It never blocks, refuses or delays a card. A card that cannot be raised strands the run that
// is parked on it, so this module only ANNOTATES: `ok` is a measurement, and a card whose `ok` is false is raised,
// answered and settled exactly like one whose `ok` is true. The call site treats a throw as "no verdict" for the same
// reason, and `checkChoices` is total over anything it is handed.
//
// WHAT IT CANNOT SEE. A prefix cannot tell whether four options really differ in kind. Four labels reading
// `Route: rename it`, `Route: move it`, `Route: delete it`, `Ask: ...` repeat a kind and are caught, but four clever
// labels that all mean "do the next small thing" pass. That is why the vocabulary sits at the front of the label,
// where the reader sees it too, and why `ok` is a floor rather than a judgement of substance.
//
// THE KINDS, in the order the design recommends them. The order is the canonical one: a complete card names its
// directions in this order, and the recommended one is first.
export const CLARIFY_KINDS = ["finish", "deeper", "route", "ask"];

/** The label each kind is drawn as. One spelling, so the card and a test cannot word the same kind differently. */
export const CLARIFY_KIND_LABELS = { finish: "Finish", deeper: "Deeper", route: "Route", ask: "Ask" };

// The kind is a PREFIX of the choice label, matched at the start and followed by a colon. The gateway appends
// " (Recommended)" to the first choice, so the prefix is matched before any tail handling: "Deeper: build it
// (Recommended)" is a Deeper.
const KIND_PREFIX = /^\s*(finish|deeper|route|ask)\s*:/i;

// The clarify tool marks its best option by suffixing the label with "(Recommended)". Same spelling as the room's
// (`lib/jobs.js` `waitsOf`, which now imports this one), so the panel has one definition of "this choice was marked
// as the recommendation", not two that can drift.
export const RECOMMENDED_TAIL = /^(.*?)\s*\(recommended\)\s*$/i;

/** Whether one choice label carries the gateway's recommended marker. */
export function isRecommended(label) {
  return RECOMMENDED_TAIL.test(String(label ?? ""));
}

/** The kind a choice announces, or "" when it announces none. Shape only: the words after the colon are not read. */
export function kindOf(label) {
  const m = KIND_PREFIX.exec(String(label ?? ""));
  return m ? m[1].toLowerCase() : "";
}

const labelOf = (kind) => CLARIFY_KIND_LABELS[kind] || String(kind || "");

// The one line the card draws. Built from the verdict so the card, the history row and a test all read the same
// sentence. It names the directions in the card's own order when all four are there, and names the MISSING kinds when
// they are not - which is the whole point of drawing it: a reader can see at a glance what the card did not offer.
export function shapeLine(shape = {}) {
  const kinds = Array.isArray(shape.kinds) ? shape.kinds : [];
  const missing = Array.isArray(shape.missing) ? shape.missing : [];
  const repeated = Array.isArray(shape.repeated) ? shape.repeated : [];
  const count = Math.max(0, Number(shape.count) || 0);
  const named = kinds.map(labelOf).join(", ");
  const distinct = [...new Set(kinds)];
  const apart = distinct.map(labelOf).join(", ");
  const absent = missing.map(labelOf).join(", ");
  const twice = repeated.map(labelOf).join(", ");
  const orderNote = "out of order: the recommended choice is not first";
  if (!count) return `no choices offered · missing ${absent}`;
  // The complete card, the case the rule wants: the four directions, named in the order the card offers them.
  if (count === CLARIFY_KINDS.length && distinct.length === CLARIFY_KINDS.length && !repeated.length) {
    const lead = shape.ordered === false ? "four directions, out of order" : "four directions, in order";
    return `${lead}: ${named}${shape.ordered === false ? " · the recommended choice is not first" : ""}`;
  }
  const parts = [];
  parts.push(
    distinct.length
      ? `short: ${distinct.length} of the 4 directions (${apart})`
      : `short: none of the 4 directions in ${count} choice${count === 1 ? "" : "s"}`,
  );
  // A kind offered twice is named once by the distinct list above, so the repeat has to be said out loud.
  if (twice) parts.push(`${twice} appears twice`);
  if (absent) parts.push(`missing ${absent}`);
  if (count > CLARIFY_KINDS.length) parts.push(`${count} choices, the rule wants 4`);
  if (shape.ordered === false) parts.push(orderNote);
  return parts.join(" · ");
}

/**
 * Classify a card's choices. Returns
 *
 *   ok          all four kinds, once each, four choices, recommended first (or no marker at all to contradict)
 *   count       how many choices the card offers
 *   kinds       the kinds found, in the card's own order, duplicates included ("" entries are not kinds)
 *   missing     the kinds not present, in CLARIFY_KINDS order
 *   repeated    the kinds present more than once, in CLARIFY_KINDS order
 *   recommendedIndex  the index of the choice the tool marked recommended, or -1 when none is marked
 *   ordered     false ONLY when a recommendation is marked and it is not the first choice. With no marker there is
 *               nothing to contradict, so this stays true rather than claiming a defect the label cannot prove
 *   why         the short reason, for a tooltip or a test
 *   line        the one sentence the card draws (shapeLine above)
 *
 * Total over anything: a missing list is zero choices, a string is not a list, and a non-string choice is read as its
 * own text. No branch throws, because a throw here would be a card that never reaches the reader.
 */
export function checkChoices(choices) {
  try {
    const list = (Array.isArray(choices) ? choices : [])
      .map((c) => String(c ?? ""))
      .filter((c) => c.trim());
    const count = list.length;
    const kinds = [];
    let recommendedIndex = -1;
    list.forEach((label, i) => {
      const kind = kindOf(label);
      if (kind) kinds.push(kind);
      if (recommendedIndex < 0 && isRecommended(label)) recommendedIndex = i;
    });
    const seen = new Map();
    for (const kind of kinds) seen.set(kind, (seen.get(kind) || 0) + 1);
    const missing = CLARIFY_KINDS.filter((kind) => !seen.has(kind));
    const repeated = CLARIFY_KINDS.filter((kind) => (seen.get(kind) || 0) > 1);
    // A marker on any choice but the first is the out-of-order case the gateway cannot produce itself; a page, a
    // hand-built prompt or a model that wrote the marker into a later label can. With no marker, `ordered` stays true:
    // "nothing contradicts first" is not the same claim as "the first is marked".
    const ordered = recommendedIndex <= 0;
    const ok = count === CLARIFY_KINDS.length && !missing.length && !repeated.length && ordered;
    const reasons = [];
    if (count !== CLARIFY_KINDS.length) reasons.push(`${count} choice${count === 1 ? "" : "s"}, not 4`);
    if (missing.length) reasons.push(`missing ${missing.map(labelOf).join(", ")}`);
    if (repeated.length) reasons.push(`repeated ${repeated.map(labelOf).join(", ")}`);
    if (!ordered) reasons.push("out of order: the recommended choice is not first");
    const shape = {
      ok,
      count,
      kinds,
      missing,
      repeated,
      recommendedIndex,
      ordered,
      why: reasons.length ? reasons.join("; ") : "four directions, in order",
    };
    return { ...shape, line: shapeLine(shape) };
  } catch {
    // Unreachable for any real envelope, and still a verdict rather than a failed card: an unclassifiable set of
    // choices is drawn as "no verdict" (line "") and nothing else about the prompt changes.
    return {
      ok: false,
      count: 0,
      kinds: [],
      missing: CLARIFY_KINDS.slice(),
      repeated: [],
      recommendedIndex: -1,
      ordered: true,
      why: "the choices could not be classified",
      line: "",
    };
  }
}

/**
 * A stored verdict, read back defensively: a record written by another build (or hand-edited) arrives with the fields
 * the card and the popup read, or with null when there was no verdict at all. `line` is recomputed when the stored
 * record predates it, so an older row still draws.
 */
export function normalizeShape(shape) {
  if (!shape || typeof shape !== "object" || Array.isArray(shape)) return null;
  const kinds = (Array.isArray(shape.kinds) ? shape.kinds : []).filter((k) => CLARIFY_KINDS.includes(k));
  const missing = CLARIFY_KINDS.filter((k) => (Array.isArray(shape.missing) ? shape.missing : []).includes(k));
  const repeated = CLARIFY_KINDS.filter((k) => (Array.isArray(shape.repeated) ? shape.repeated : []).includes(k));
  const count = Math.max(0, Number(shape.count) || 0);
  const recommendedIndex = Number.isFinite(Number(shape.recommendedIndex)) ? Number(shape.recommendedIndex) : -1;
  const ordered = shape.ordered === false ? false : true;
  const out = {
    ok: Boolean(shape.ok),
    count,
    kinds,
    missing,
    repeated,
    recommendedIndex,
    ordered,
    why: String(shape.why || ""),
    // The gate's sentence, when this card was raised after a bounce it did not honour. Empty on every ordinary
    // card, so no surface has to guess whether a warning exists.
    warning: String(shape.warning || ""),
  };
  return { ...out, line: String(shape.line || "") || shapeLine(out) };
}

// ---- the shape gate ------------------------------------------------------------------------------------------------
//
// THE READER'S RULE, added to this build: the panel must not ACCEPT the bad shape at all. A clarify whose question
// body is over 500 words, or that offers fewer than four clickable choices, is bounced back to the asking agent once
// with a one line error naming the fix; the agent rewrites it and raises it again. The second bad attempt is raised
// anyway, carrying a visible warning, because a parked run must never be stranded by a shape gate: a refused ask with
// no card is worse than an ugly card.
//
// WHAT COUNTS AS AN OPTION. What the card will actually draw as a button: the run's own `choices` when it passed any,
// else the options lifted from a numbered list at the end of the prompt (lib/clarify-numbered-choices.js). A card with
// no choices and no liftable list has nothing to press, which is the shape the reader's screenshot showed.
//
// This module still never blocks. It returns a VERDICT; lib/jobs.js decides whether this ask is bounced (first) or
// raised with the warning (second), and it raises on any doubt - a gate that throws must not lose a card.

/** The most words a question body may carry before the ask is bounced. */
export const SHAPE_WORD_CAP = 500;

/** The fewest clickable choices a card may offer before the ask is bounced. */
export const SHAPE_CHOICE_MIN = 4;

/** Words in a question body, by whitespace. Total over anything. */
export function wordCount(text) {
  const clean = String(text == null ? "" : text).trim();
  return clean ? clean.split(/\s+/).length : 0;
}

/**
 * Judge one ask against the reader's shape rule.
 *
 * @param {{question?: string, choices?: string[], lifted?: {options?: string[]}|null}} ask
 * @returns {{ok: boolean, words: number, offered: number, why: string, error: string, warning: string}}
 *   `ok` is the rule met; `error` is the one line sent back to the asking agent; `warning` is the sentence the raised
 *   card carries when a second bad attempt is accepted.
 */
export function checkAsk(ask = {}) {
  const question = String(ask?.question == null ? "" : ask.question);
  const words = wordCount(question);
  const choices = (Array.isArray(ask?.choices) ? ask.choices : []).map((c) => String(c ?? "")).filter((c) => c.trim());
  const lifted = (Array.isArray(ask?.lifted?.options) ? ask.lifted.options : []).map((c) => String(c ?? "")).filter((c) => c.trim());
  const offered = choices.length || lifted.length;
  const reasons = [];
  if (words > SHAPE_WORD_CAP) reasons.push(`the question body is ${words} words`);
  if (offered < SHAPE_CHOICE_MIN) reasons.push(`it offers ${offered} option${offered === 1 ? "" : "s"}`);
  const ok = reasons.length === 0;
  // ONE LINE, and it names both numbers so the agent can see what to cut, then the fix in the reader's own words.
  const error = ok
    ? ""
    : `clarify refused: ${reasons.join(" and ")}. Keep it under ${SHAPE_WORD_CAP} words and pass ${SHAPE_CHOICE_MIN} options as choices, then ask again.`;
  const warning = ok
    ? ""
    : `shape warning: this ask broke the rule twice (${reasons.join(", ")}); it is drawn anyway so the run is not stranded - the rule is under ${SHAPE_WORD_CAP} words and ${SHAPE_CHOICE_MIN} options as choices`;
  return { ok, words, offered, why: reasons.join(" and "), error, warning };
}
