// THE SETTLE NOTE: one line on an initiative when a card settles outside every wave.
//
// WHAT IT SAYS AND WHY. A row that names no wave is a row nobody planned into a sequence: the settle is the one
// moment the panel knows the work ended without one, and the initiative that holds its tree is where a reader looks
// next. So the settle writes `#<id> settled with no wave` on that initiative's log - the same append-only log a
// reader types into and an assistant's INITIATIVE NOTE line lands on - and the number stops being a dashboard fact
// nobody owns.
//
// RATE LIMITED PER INITIATIVE, PER HOUR, and the limit is read from the log itself. There is no new field and no
// side file: a note whose text is exactly this sentence and whose `at` is inside the window IS the limit's record,
// so a restart, a second settle and a crash between the write and anything else all see the same truth. The note
// text is per card, but the limit is per initiative - eight cards settling in an hour are one reminder to look at
// the map, not eight.
//
// ONLY THE TREE'S FIRST ACTIVE INITIATIVE is written. A tree may belong to several pieces of work (lib/initiatives.js
// allows it), and "one initiative note" is the contract: the first id the store's index lists is the one the chart's
// first chip draws, so the reminder lands where the reader presses first. A row that names no tree, or a tree no
// active initiative holds, writes nothing at all - there is nowhere honest to put it, and the row's own card stays
// the one record of the settle.
import { normTreePath } from "./initiatives.js";

/** One hour, in milliseconds: the window a second settle reads the first one through. */
export const SETTLE_NOTE_WINDOW_MS = 60 * 60 * 1000;

/** The sentence a settle writes, and the only shape `settleNoteDue` counts. */
export function settleNoteText(taskId) {
  const id = Number(taskId);
  return Number.isFinite(id) && id > 0 ? `#${id} settled with no wave` : "";
}

// The shape the rate limit reads. Anchored, both ends: a reader writing about this sentence is not the panel's own
// reminder, and only the panel's own words may spend the hour.
const SETTLE_NOTE_SHAPE = /^#\d+ settled with no wave$/;

/** Is this note one of the settle reminders? */
export function isSettleNote(text) {
  return SETTLE_NOTE_SHAPE.test(String(text ?? "").trim());
}

/**
 * True when this initiative has NOT carried a settle reminder inside the window. `notes` is any order (the store's
 * `notesFor` answers newest first); the check scans it whole, which is bounded by the log's own 200-entry cap.
 * A note with a clock this panel cannot parse cannot block: an unreadable `at` is no record.
 */
export function settleNoteDue(notes = [], now = Date.now()) {
  const at = Number(now) || Date.now();
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!isSettleNote(note?.text)) continue;
    const when = Date.parse(String(note?.at || ""));
    if (!Number.isFinite(when)) continue;
    if (Math.abs(at - when) < SETTLE_NOTE_WINDOW_MS) return false;
  }
  return true;
}

/**
 * What the settle would write, and whether the hour allows it. Pure: reads the store, writes nothing. The driver
 * performs the note through the same store method the routes use (`addNote`), with the panel as the author.
 *
 * @param {{initiatives?: object, task?: object, now?: number}} args
 * @returns {{initiative: string, text: string, due: boolean, why: string}|null} null when there is nowhere to write
 */
export function planSettleNote({ initiatives = null, task = null, now = Date.now() } = {}) {
  const text = settleNoteText(task?.id);
  if (!text) return null;
  const tree = String(task?.worktree ?? "").trim();
  if (!tree) return null;
  if (!initiatives || typeof initiatives.forTree !== "function") return null;
  const held = initiatives.forTree(tree) || [];
  const initiative = String(held[0]?.id || "").trim();
  if (!initiative) return null;
  const notes = typeof initiatives.notesFor === "function" ? initiatives.notesFor(initiative) : [];
  const due = settleNoteDue(notes, now);
  return {
    initiative,
    text,
    due,
    why: due
      ? `#${Number(task.id)} settled with no wave and its tree ${normTreePath(tree)} is filed on ${initiative}: the note is written once an hour`
      : `#${Number(task.id)} settled with no wave, but ${initiative} already carries a settle reminder inside the hour: nothing is written`,
  };
}
