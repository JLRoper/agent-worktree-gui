// THE QUESTION'S OWN BODY: what the panel stores, what the card draws, and what a hand-off quotes.
//
// WHY THIS EXISTS. A WORKER's clarify question arrives through lib/jobs.js exactly as the run raised it, and a run
// that loops one question can raise a hundred thousand characters of it. lib/assistant.js `ensureAskCap` bounds only
// what the ASSISTANT writes, so a worker's question went into the record whole: the card drew it whole, the history
// kept it whole, and the owner ask quoted it whole, which is one card the reader cannot get past.
//
// THE BOUND IS ONE NUMBER, SHARED WITH ASK_TEXT_CAP, so the two surfaces cannot drift. It is a STORE bound, never a
// silent cut: `boundQuestion` hands back the length that was raised and how many characters were dropped, the job
// record keeps both, and the card says so by name. The run still holds its own question; the panel answers the
// PROMPT, not the text, so an answer is delivered exactly as it was before this bound existed.
import { ASK_TEXT_CAP } from "./assistant/config.js";

/** The most characters of one question the panel stores. The same number as the assistant's own ask guard. */
export const QUESTION_TEXT_CAP = ASK_TEXT_CAP;

/**
 * Bound one question body for storage.
 *
 * @param {string} text  the question as the run raised it
 * @param {number} [cap] the character budget, defaulting to the one number above
 * @returns {{text: string, chars: number, cut: number}} the stored text, what was raised, and what was dropped
 */
export function boundQuestion(text, cap = QUESTION_TEXT_CAP) {
  const full = String(text ?? "");
  const limit = Math.max(1, Number(cap) || QUESTION_TEXT_CAP);
  const chars = full.length;
  if (chars <= limit) return { text: full, chars, cut: 0 };
  return { text: full.slice(0, limit), chars, cut: chars - limit };
}

/** Digits grouped for a count a reader reads: 192000 -> "192,000", and 0 -> "0". */
export function groupDigits(n) {
  return String(Math.max(0, Math.trunc(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * The one sentence a surface says when what it shows is the cut text. Empty when nothing was dropped, so a surface
 * draws nothing for an ordinary question.
 */
export function questionCutLine({ chars = 0, kept = 0 } = {}) {
  const raised = Math.max(0, Math.trunc(Number(chars) || 0));
  const shown = Math.max(0, Math.trunc(Number(kept) || 0));
  const dropped = Math.max(0, raised - shown);
  if (!dropped) return "";
  return `cut at ${groupDigits(shown)} characters: ${groupDigits(dropped)} of ${groupDigits(raised)} characters are not shown`;
}
