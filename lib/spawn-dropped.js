// A SPAWN LINE THAT BECOMES NOTHING WAKES ITS AUTHOR ONCE (queue row 1100).
//
// MEASURED BY THE READER, 2026-12-14, three lines against a standing tree: the journal recorded
// `spawn-lines | turn d4245d58: 1 SPAWN line read - 1 parsed, 0 unparsed`, and /api/jobs held no job whose cwd was
// that tree. The reader asked why nothing warned him and there was no answer, because the wake that already existed
// speaks only for a REFUSED line (`raiseSpawnRefusalCard` -> `wakeRefusedCommand`) and neither silent shape is a
// refusal at the moment it happens:
//
//   unparsed     the grammar could not read the line. `journalSpawnIntake` wrote `spawn-unparsed` with its length and
//                the parser's reason, and no job, no card and no wake followed. Row 1101 did not touch this half.
//   not applied  the line parsed, named a row, and the start the row was owed did not happen. A SPAWN IN into a tree
//                whose thread carried a finished run is the measured one: the harvest journalled the hold sentence,
//                settled the debt `failed` and left the row waiting for a digest nobody reads.
//
// SO THERE IS ONE DOOR, `Assistant#wakeDroppedSpawn`, fed from the two moments the harvest can see a line die (an
// unparsed SPAWN in `journalSpawnIntake`, a SPAWN-family start that returned no run in `applyActions`) and from the
// watchdog's re-read of a turn the harvest never saw end (`checkSpawns`). It carries the line, the reason and the
// row, and it is deduped by turn and line twice: an in-process set, and a stamp on the line's command audit entry
// (`droppedWokeAt`), which is what answers a boot that reads the same stored turn again. The refusal door reads the
// same stamp in the other direction, so a line refused and then judged again is one wake and not two.
//
// THE GRAMMAR IS NOT RE-SPELLED HERE. The reason is `readSpawnLine`'s own sentence (lib/spawn-line.js, which calls
// the harvest's parser, lib/assistant/actions.js), and `rowIdNamed` reads a ROW TOKEN only: it says which row the
// author MEANT so the wake can name it, and it never decides whether the line was read. That is why the token scan
// is allowed to be lenient where the parser is strict - a line that named a row and was dropped still owes that row
// an answer, and "none" is the honest name when it named no row at all.
//
// Read only and pure: strings in, strings and one number out. Nothing here wakes, writes or starts anything.

/** The wake rule a dropped SPAWN line is filed under. An EVENT, so the hourly sweep budget can never drop it. */
export const SPAWN_DROPPED_RULE = "spawn-dropped";

const clip = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// A ROW TOKEN, and nothing else. The line's HEADER is the part before its pipe (a brief after the pipe is prose and
// may quote any number it likes), and in that header the two shapes the grammar offers are `#12` and `ROW 12`. The
// first one wins: a line carrying both is a line the grammar would refuse for two ids, and the wake only needs one
// to name.
const HASH_ROW = /(?:^|\s)#(\d+)(?=\s|$)/;
const WORD_ROW = /(?:^|\s)ROW\s+#?(\d+)(?=\s|$)/i;

/**
 * The row id a raw SPAWN line NAMED, read leniently because the line itself may be unreadable.
 *
 * @param {string} line the line as the author wrote it
 * @returns {number|null} the id, or null when the line named none
 */
export function rowIdNamed(line) {
  const header = String(line ?? "").split("|")[0];
  const hit = HASH_ROW.exec(header) || WORD_ROW.exec(header);
  if (!hit) return null;
  const id = Number(hit[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * The live job a reason NAMES, or null (queue row 1369).
 *
 * A reason can be true and still make the ordinary closing instruction a lie: "task #1366 already has a live run
 * (job 2ff3cdf9 on thread ..., running)" is the panel saying the work is IN FLIGHT, and "write the corrected line in
 * your next reply" would put a second worker on the same files. Measured 2026-12-21: a notice whose `why` named a
 * live job ended with the re-issue sentence anyway. The sentence a reader can act on is the remedy the refusal
 * itself carries - wait for that job, or steer it - and that is what this classifier is for.
 *
 * Read from the shapes the panel writes, never from prose about jobs in general: a run that ENDED is named with
 * `ended`/`cancelled` and is not live, and a tree hold is `TREE HELD by job`.
 * @param {string} reason
 * @returns {{jobId:string|null, thread:string|null}|null}
 */
export function liveJobInReason(reason = "") {
  const s = String(reason || "");
  if (!/\b(?:already has a live run|judged live by|TREE HELD by job)\b/i.test(s)) return null;
  const hit =
    /\(job\s+([A-Za-z0-9_-]+)\s+on thread\s+([A-Za-z0-9_.:-]+)/i.exec(s) ||
    /\bTREE HELD by job\s+([A-Za-z0-9_-]+)(?:\s+on thread\s+([A-Za-z0-9_.:-]+))?/i.exec(s) ||
    /\(job\s+([A-Za-z0-9_-]+)[,)]/i.exec(s);
  return { jobId: hit?.[1] ? String(hit[1]) : null, thread: hit?.[2] ? String(hit[2]) : null };
}

/**
 * THE WAKE ITSELF: one message naming the line, the reason, the fix and the row it answered.
 *
 * The voice is the refusal wake's (`wakeRefusedCommand`), on purpose: both ask the author to write the line again in
 * its next reply, and an author that meets one shape in one tone and the other in another has to work out that the
 * panel is saying the same thing twice.
 *
 * `readback` is the EVIDENCE a store-read verdict carries (queue row 1177): `{reads, windowMs}` - how many times the
 * job store was read for this line, and the window those reads were spread over. "So nothing was started" is only
 * true after a window that has CLOSED with the store still empty, and a notice that says it carries the count that
 * proves it. A line whose start answered no run has no readback, because nothing was read back: the panel's own call
 * answered.
 *
 * THREE REASONS THAT END THE INSTRUCTION, and each one replaces it with the fact (queue row 1369):
 *
 *   a live job   the reason names a run that is still working, so writing the line again is the duplicate the guard
 *                exists to stop - the notice says wait or steer, and never "write the corrected line";
 *   a closed row the row reads done, so nothing is owed to it and nothing may be started for it;
 *   both         the live run is the more specific fact and is named first.
 *
 * @param {{turnId?:string|null, line?:string, reason?:string, remedy?:string, rowId?:number|null, form?:string, readback?:{reads:number, windowMs:number}|null, rowClosed?:boolean}} what
 * @returns {string} the message, without the rule tag the door puts in front of it
 */
export function spawnDroppedText({ turnId = null, line = "", reason = "", remedy = "", rowId = null, form = "SPAWN", readback = null, rowClosed = false } = {}) {
  const turn = String(turnId || "").trim();
  const id = Number(rowId);
  const row = Number.isFinite(id) && id > 0 ? `row #${id}` : "";
  const label = String(form || "").trim().toUpperCase() === "SPAWN IN" ? "SPAWN IN" : "SPAWN";
  const reads = Number(readback?.reads) || 0;
  const windowMs = Number(readback?.windowMs) || 0;
  const live = liveJobInReason(reason);
  const checked =
    live
      ? ""
      : reads > 0 && windowMs > 0
      ? `the check: the job store was read ${reads} time${reads === 1 ? "" : "s"} over the ${Math.round(windowMs / 60_000)}-minute cut window, and the window is closed with nothing behind this line - a line whose cut is merely slow is not reported`
      : "";
  const liveWhere = live ? `${live.jobId ? `job ${live.jobId}` : "that run"}${live.thread ? ` on thread ${live.thread}` : ""}` : "";
  // A WINDOW THAT CLOSED ON A LIVE JOB WAS NOT EMPTY (queue row 1369): the read-back line says the store held nothing
  // across the window, and a reason that names a live job says the opposite. The live run is the evidence, so the
  // read-back claim is the one that goes - printing both is the contradiction this notice exists to stop.
  const fix = live
    ? `the fix: wait for ${liveWhere} to end, or steer it - writing the line again would put a second worker on the same files`
    : String(remedy || "").trim()
      ? `the fix: ${clip(remedy, 400)}`
      : "";
  const closing = live
    ? `nothing is owed to this line: ${liveWhere} is live, so do not write it again${row ? ` for ${row}` : ""} - wait for it, or steer it.`
    : row && rowClosed
      ? `${row} reads done, so nothing is owed to it: do not write the line again, and do not start a worker for it.`
      : `Write the corrected line in your next reply${row ? ` for ${row}` : ""}, and do not tell the reader this one happened.`;
  return [
    `turn ${turn || "unknown"}: your ${label} line was not carried out, so nothing was started: "${clip(String(line ?? "").trim(), 400)}"`,
    `why: ${clip(String(reason || "").trim() || "the panel did not carry the line out", 300)}`,
    fix,
    checked,
    row ? `the line answers ${row}.` : "the line names no row, so nothing is owed to one.",
    closing,
  ]
    .filter(Boolean)
    .join("\n");
}
