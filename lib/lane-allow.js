// THE RECORDED OVERLAP EXCEPTION, read the one way every lane check reads it (queue row 1306).
//
// A `laneAllow` entry is a person's decision: this row MAY share one file with one live holder. Three readers ask
// the question - the digest's SKIP sentence, `laneRefusal` over two rows' claims, and `treeLaneRefusal` over a live
// tree's own files - and the door that writes the entry (`queue action allow-overlap`) is a fourth view. Until this
// module existed each of them compared the entry by a different name:
//
//   1. the row lane compared the holder ROW id, which is what the door stored;
//   2. the cut's tree lane named its holder by the panel's job id and the run's gateway id, and its holder carried no
//      row id at all, so no entry could ever cover it - the second filter re-refused what the first had allowed;
//   3. ONE run has TWO names on this panel (the gateway's `run_...` id and the panel's own `ec0a26cb` job id), and a
//      batched run holds SEVERAL rows. An entry keyed by one row id covers one row of the batch, so the check went on
//      refusing, naming the next row of the same run, and five entries were needed for one decision - and even then
//      the file the check keyed on was not the file the entry named.
//
// So the identity is a SET, on both sides: `runs[]` on the entry and `runs[]` on the holder, each holding every name
// that run is known by. The entry covers the holder when the sets intersect, when it names the holder's row, or -
// for a hand-written entry that names nothing - when it names the file (`holder: null` with no runs, the only shape
// that means "any holder", weaker than a recorded decision and never written by the door).
//
// The FILE is compared with the lane's own matcher (`filesIntersect`), never with string equality: an entry on `docs`
// covers `docs/audit/assets/x.png`, because that is the same directory on both sides of the comparison.
import { filesIntersect, normQueueFile } from "./queue-files.js";

export const LANE_ALLOW_RUN_MAX = 120;
export const LANE_ALLOW_RUNS_MAX = 4;

/** One run name, trimmed and bounded. A name is an id, never a sentence, so clipping cannot change its meaning. */
export const normLaneRun = (raw) => {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  return s.length > LANE_ALLOW_RUN_MAX ? s.slice(0, LANE_ALLOW_RUN_MAX) : s;
};

/** The run names an entry or a holder carries, deduplicated and bounded. */
export function normLaneRuns(raw) {
  const out = [];
  for (const entry of Array.isArray(raw) ? raw : raw === null || raw === undefined ? [] : [raw]) {
    const run = normLaneRun(entry);
    if (run && !out.includes(run)) out.push(run);
    if (out.length >= LANE_ALLOW_RUNS_MAX) break;
  }
  return out;
}

/**
 * Every name of the run a holder is on. The two lanes build their holders differently - the row lane sets `jobId`
 * to the gateway run id, the tree lane sets `jobId` to the panel's job id and `runId` to the gateway's - so a holder
 * that states only one of them still answers with what it has, and a holder that carries `runs` answers with all.
 */
export function holderRuns(holder) {
  const out = [];
  const add = (raw) => {
    for (const run of normLaneRuns(raw)) if (!out.includes(run)) out.push(run);
  };
  add(holder?.runs);
  add([holder?.runId, holder?.jobId, holder?.panelId]);
  return out;
}

/** Whether the entry names a holder at all: a row id or a run name. Neither means "any holder on this file". */
export const laneAllowNamesHolder = (allow) =>
  Boolean(allow) &&
  ((allow.holder !== null && allow.holder !== undefined && Number(allow.holder) > 0) ||
    normLaneRuns(allow?.runs).length > 0);

/**
 * Does one recorded exception cover this holder on this file?
 *
 * `holder` is whatever a lane check names: `{id, runs?, runId?, jobId?}` for a row, and the same plus `path` and
 * `branch` for a live tree. `file` is the key the check is about - the row's own claim in the row lane, the cut's
 * computed file in the tree lane - and the entry's file is compared with the same boundary matcher.
 */
export function laneAllowCovers(allow, holder, file) {
  if (!allow || typeof allow !== "object") return false;
  if (!String(allow.by || "").trim()) return false; // a waiver nobody signed is not a decision
  const key = normQueueFile(allow.file);
  if (!key || !filesIntersect(key, file)) return false;
  const runs = normLaneRuns(allow?.runs);
  const rowId = Number(allow.holder);
  const namesRow = Number.isFinite(rowId) && rowId > 0;
  if (!namesRow && !runs.length) return true;
  if (namesRow && Number(holder?.id) === rowId) return true;
  if (!runs.length) return false;
  const held = holderRuns(holder);
  return runs.some((run) => held.includes(run));
}

/** The entry a door writes for one holder run on one file: the run's every name, and the row the decision named. */
export function laneAllowEntry({ file, holder = null, by = "", at = null, reason = "" }) {
  const key = normQueueFile(file);
  const who = String(by || "").trim();
  if (!key || !who) return null;
  const rowId = Number(holder?.id);
  return {
    file: key,
    holder: Number.isFinite(rowId) && rowId > 0 ? rowId : null,
    runs: holderRuns(holder),
    by: who,
    at: at && Number.isFinite(Date.parse(String(at))) ? new Date(String(at)).toISOString() : null,
    reason: String(reason || "").trim(),
  };
}
