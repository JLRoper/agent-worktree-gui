// lib/panel-watch.js - the board's watchdog sweep, as data.
//
// WHY: the panel has a sentry for its own assistant (the `sweep()` pass in lib/assistant.js), but nothing
// watches the BOARD from outside a panel turn: a run that died while nobody was looking, a run still marked
// running an hour later, a settle the wake budget refused. tools/panel-watch.mjs is that watch on a clock, and
// this module is its one decision: which runs are news, and which are history.
//
// THE DEFECT THIS FILE EXISTS TO PREVENT. The watch kept its one-shot set as a list, sorted the ids (they are
// hex, so sorted is alphabetical) and cut the list to the newest 200 BY THAT ORDER. Every id that sorts low was
// dropped on the next save, so the next pass called it new again: the same two ended runs, named in a fresh
// "Watchdog: FAILED ..." turn every ten minutes, long after both had fallen out of the job store. Nothing on
// the board could act on them. The set is now keyed by id with the time it was first reported, and it is pruned
// by RECENCY - an id the feed still names is never pruned at all.
//
// TWO CLASSES, and the difference between them is the whole fix:
//
//   LIVE      a failed run the job store still holds whose record carries no `endedAt`: it is failing NOW, so
//             it is reported on every pass until it ends or a repair replaces it. Silence here is the opposite
//             bug - a live failure nobody hears about.
//   HISTORY   a failed run whose record already carries `endedAt`, or one the job store no longer holds at all
//             (the panel resurrects runs from the gateway's own history, and those are not in jobs.json):
//             reported ONCE, recorded in the state file, and never again - while the feed keeps naming it, and
//             for the retention window after it leaves. A failed run that has ended is a fact about the past;
//             it is not a condition that becomes true again.
//
// A REPORT THAT NEVER LANDED IS NOT CONSUMED. The caller writes the state file only after the panel accepted
// the announce (tools/panel-watch.mjs). Recording an alert the assistant never saw would be the same silence
// this file is fixing, one layer down.
//
// A REPORT ABOUT A REPORT IS NOT A FAILURE. The watch's alert is itself a turn ("Watchdog: FAILED <id> - ..."),
// and a run woken that way can die like any other - on 2026-12-05 two of them died every eleven minutes asking
// for 131072 max tokens on a prompt that quoted the whole previous chain, while the watch reported each new
// corpse as news. That is a chain that grows one link per pass and tells the reader nothing: the run the link is
// about was already reported when the alert that woke it was announced. So a failed run whose OWN prompt starts
// with the watch's prefix is a SECOND-GENERATION report: when the run it names is already in the reported set,
// the line is a no-op (recorded, never said); when that run is not in the set, the line CARRIES THE FIRST RUN'S
// ID and a fixed phrase, never the quoted chain. The chain stops at depth two either way.
import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
// THE FOURTH TRIGGER (lib/idle-queue.js): an assistant holding queued rows with nothing of its own running. The
// other three are about a run - a failure, a long run, and (in the sentry) a stalled one - and none of them can
// fire on a queue, because a queue makes no events. The decision lives in its own module and this file composes
// it with the two run classes below, so the watchdog still makes ONE pass with ONE state file.
import { IDLE_QUEUE_MINUTES, idleQueueSweep, normalizeHolds, normalizeLadder } from "./idle-queue.js";
// The window is this module's own default as well: a caller configuring the watchdog reads ONE constant, from the
// module it is configuring, and the tool and the tests cannot disagree about ten minutes.
export { IDLE_QUEUE_MINUTES };

export const PANEL_WATCH_STATE_VERSION = 1;

// How long a reported id is remembered after the feed stops naming it. Seven days is long enough that a gateway
// restart which hides a run for an hour cannot resurrect it, and short enough that the file cannot grow forever.
export const REPORTED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// A ceiling on the remembered ids, applied by RECENCY (oldest first) and never by id order. The retention above
// is the real bound; this is the belt beside it, for a feed that names thousands of runs at once.
export const REPORTED_CAP = 5000;

// The statuses this sweep treats as a failed run. `rejected` is the gateway's refusal; `error` is what an older
// store wrote before the statuses were unified.
export const FAILED_STATUS = new Set(["failed", "rejected", "error"]);

// What every alert this sweep says begins with (announceText), and the two line shapes it puts after the prefix.
// A run whose OWN prompt begins with the prefix was woken by a watchdog alert, so its failure is a report about
// a report rather than a failure of its own (see `watchdogSubjectOf`).
export const WATCHDOG_ALERT_PREFIX = "Watchdog: ";
const WATCHDOG_SUBJECT = /^\s*Watchdog:\s*(?:FAILED|LONG RUN)\s+([A-Za-z0-9_-]+)/;

// The panel kills a run at 60 minutes; 55 is the point where "still running" is worth a person's look.
export const LONG_RUN_MINUTES_DEFAULT = 55;

const ISO = (ms) => new Date(Number(ms) || 0).toISOString();

function clip(text, max) {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
}

/**
 * The ids the JOB STORE holds, which is not the same list the panel serves: /api/jobs also carries runs the
 * panel resurrected from the gateway after the store let them go. A run absent from this set is one the board
 * has no record of, so no row, queue or repair can be keyed on it.
 */
export function jobStoreIds(store) {
  const list = Array.isArray(store) ? store : Array.isArray(store?.jobs) ? store.jobs : [];
  const ids = new Set();
  for (const job of list) {
    const id = String(job?.id == null ? "" : job.id).trim();
    if (id) ids.add(id);
  }
  return ids;
}

/** The name a line uses for a run: the card's title when it has one, the prompt's first words when it does not. */
function nameOf(job) {
  return clip(job?.title || job?.label || job?.prompt || job?.thread || "a run", 70);
}

/**
 * THE RUN A WATCHDOG ALERT WAS ABOUT, when this run IS a watchdog alert. The prompt is where the panel's say
 * puts the block it was handed ("Watchdog: FAILED <id> - ..."), and the title is where a card carries it, so both
 * are read. The FIRST id after the prefix is the newest link: the run this one was reporting on. Anything else -
 * a human turn that happens to begin "Watchdog: why ..." - is not an alert and answers null.
 */
export function watchdogSubjectOf(job) {
  const text = String(job?.prompt || job?.title || "");
  const match = WATCHDOG_SUBJECT.exec(text.trimStart());
  return match ? match[1] : null;
}

/**
 * THE RUN A WATCHDOG CHAIN IS REALLY ABOUT. One link names the previous one, so a chain of twelve links read one
 * link at a time names twelve runs; walked to the end it names the one original. The walk follows the feed while
 * the run it lands on is ITSELF an alert, so a chain reports once, on its origin. A bounded walk: a caller cannot
 * make this loop by hand-stamping a cycle, and the depth is far above any chain this board has made.
 */
export function watchdogOriginOf(job, byId = null, depth = 8) {
  let id = watchdogSubjectOf(job);
  const seen = new Set();
  while (id && !seen.has(id) && seen.size < depth) {
    seen.add(id);
    const next = byId && typeof byId.get === "function" ? watchdogSubjectOf(byId.get(id)) : null;
    if (!next) break;
    id = next;
  }
  return id;
}

/**
 * WHO OWNS THE RUN, as the line says it. A resolved owner is named by its id ("assistant-3", the same id every
 * other surface routes on). An UNRESOLVED owner says so: the old line named nobody, and a reader filled the gap
 * with Assistant #1, which is how an alert about Assistant #3's row read like #1's own work. Never a guess.
 */
export function ownerSuffix(owner) {
  const id = String(owner || "").trim();
  return id ? ` (owner: ${id})` : " (owner unknown)";
}

/**
 * A line with its owner label replaced, or added. One function owns the shape, so the tool that decides a line
 * is news and the panel that delivers it cannot disagree about the words: the panel re-resolves the owner and
 * re-labels the line through this, which is what keeps a caller's guess out of the delivered text.
 */
export function withOwner(line, owner) {
  const base = String(line == null ? "" : line)
    .replace(/\s*\(owner(?:: [^)]*| unknown)\)\s*$/i, "")
    .trim();
  return `${base}${ownerSuffix(owner)}`;
}

/** What the run died on, in the panel's own words (the gateway refusal is built in lib/jobs.js). */
function reasonOf(job) {
  const reason = job?.outcome?.reason || job?.outcome?.detail || job?.error || job?.completion?.reason || "";
  return clip(reason, 120);
}

/**
 * One failed run's line. The shape is the one the panel's assistant has been reading for weeks - `FAILED <id> -
 * <what it was> [<why>]` - so a reader looking at two turns sees the same fact, and the parenthesis says which
 * class this report belongs to. The owner is the LAST parenthesis and is always present: a run whose owner cannot
 * be resolved says "owner unknown" rather than leaving the reader to assume Assistant #1.
 *
 * `carries` is the SECOND-GENERATION shape: the run that died was itself a watchdog alert, so the line names the
 * run that alert was about and says the neutral fact, instead of quoting the prompt's chain of FAILED lines. The
 * chain is never copied into a new line; that is what made it grow a link per pass.
 */
export function failedLine(job, { gone = false, ended = false, owner = null, carries = null } = {}) {
  const id = String(job?.id == null ? "" : job.id);
  const reason = reasonOf(job);
  const why = reason ? ` [${reason}]` : "";
  if (carries) return `FAILED ${carries} - the watchdog report about this run failed${why}${ownerSuffix(owner)}`;
  const note = gone
    ? " (the job store no longer holds this run)"
    : ended
      ? " (the run already ended; this is its one report)"
      : "";
  const body = `FAILED ${id} - ${nameOf(job)}${why}${note}`;
  return `${body}${ownerSuffix(owner)}`;
}

/**
 * A run still marked running past the window. It is a live condition, so it is said on every pass it is true.
 *
 * `bootedAt` is the panel's own boot, and it is what keeps the watchdog off a card the panel INHERITED (queue row
 * 1207). A job whose last recorded activity predates this process, AND whose turn began before it, is a job this panel
 * has never watched work: the age is the panel's absence, not the run's length, and firing on it wakes the board about
 * a turn nobody there can see. Measured at the 00:34:14Z restart, where four killed runs came back running with
 * 182-198 minute ages and one card read running for 49 hours; a card that really is long-running inside this process
 * has activity since boot and is still reported.
 *
 * BOTH STAMPS, not just the activity. A run STARTED after this panel booted is this panel's own turn even when its
 * session row has not been written since it was last used - measured on the board this rule was written from, where the
 * two watch turns started at 03:09:51 and 03:10:08 carried `lastActiveAt` stamps 48 hours old from the threads they
 * continue. Judging those by activity alone would silence the window for every new run on an old thread.
 */
export function longRunLine(job, now = Date.now(), longRunMinutes = LONG_RUN_MINUTES_DEFAULT, owner = null, bootedAt = null) {
  const started = Date.parse(String(job?.startedAt || job?.createdAt || ""));
  if (!Number.isFinite(started)) return null;
  // The activity stamp the board serves is `lastActiveAt`, a number in ms on this panel and an ISO string in a
  // fixture; the run's own start is the fallback for a job whose session row has no stamp at all.
  const activeRaw = job?.lastActiveAt ?? job?.startedAt ?? job?.createdAt;
  const active = typeof activeRaw === "number" ? activeRaw : Date.parse(String(activeRaw || ""));
  const boot = typeof bootedAt === "number" ? bootedAt : Date.parse(String(bootedAt || ""));
  const inheritedTurn = Number.isFinite(started) && Number.isFinite(boot) && started < boot;
  const inheritedActivity = Number.isFinite(active) && Number.isFinite(boot) && active < boot;
  if (inheritedTurn && inheritedActivity) return null;
  const minutes = Math.round((Number(now) - started) / 60_000);
  if (minutes <= Math.max(1, Number(longRunMinutes) || LONG_RUN_MINUTES_DEFAULT)) return null;
  return `${`LONG RUN ${String(job.id)} - ${nameOf(job)} has been running ${minutes} min`}${ownerSuffix(owner)}`;
}

/** A state document, whatever the file held: a missing file, an old shape and a hand-edited one all read. */
export function normalizeWatchState(raw) {
  const state = raw && typeof raw === "object" ? raw : {};
  const reported = {};
  for (const [id, at] of Object.entries(state.reported && typeof state.reported === "object" ? state.reported : {})) {
    const key = String(id || "").trim();
    const when = Date.parse(String(at || ""));
    if (key) reported[key] = Number.isFinite(when) ? ISO(when) : ISO(0);
  }
  // THE IDLE BOOK (`lib/idle-queue.js`): per assistant, when its idle stretch was first seen, the queued set the
  // last directive named, the escalation that set has earned, and any stated `HELD FOR` hold on its rows. Kept
  // beside `reported` because both are one-shot memory and both are the watchdog's own: a file written before
  // these fields existed reads as an empty ladder and no holds, which costs one extra nudge, never a wrong one.
  const idle = {};
  for (const [id, entry] of Object.entries(state.idle && typeof state.idle === "object" ? state.idle : {})) {
    const key = String(id || "").trim();
    if (!key || !entry || typeof entry !== "object") continue;
    const since = Number(entry.since);
    idle[key] = {
      since: Number.isFinite(since) && since > 0 ? since : 0,
      key: entry.key == null ? null : String(entry.key),
      ladder: normalizeLadder(entry.ladder),
      holds: normalizeHolds(entry.holds),
    };
  }
  // The parked card's own one-shot: the row set last offered to the reader.
  const parkedKey = String(state.parked?.key || "").trim();
  return {
    version: PANEL_WATCH_STATE_VERSION,
    reported,
    idle,
    parked: parkedKey ? { key: parkedKey, at: ISO(Date.parse(String(state.parked?.at || "")) || 0) } : { key: "", at: "" },
    // The `wake-suppressed` journal count this sweep last saw, so a new suppression is news and a rotating
    // journal (which makes the count DROP) is not.
    suppressed: Math.max(0, Number(state.suppressed) || 0),
    // When the panel was last reported down, so an outage is news once an hour rather than every pass.
    downAt: Math.max(0, Number(state.downAt) || 0),
  };
}

/**
 * Keep the ids the feed still names, and the ones reported inside the retention window; drop the rest oldest
 * first, and only then apply the cap by recency. Order is time, never the id: that is the bug this file fixes.
 */
export function pruneReported(reported, visibleIds, now = Date.now()) {
  const visible = visibleIds instanceof Set ? visibleIds : new Set(visibleIds || []);
  const kept = [];
  for (const [id, at] of Object.entries(reported || {})) {
    const when = Date.parse(String(at || ""));
    const age = Number(now) - (Number.isFinite(when) ? when : 0);
    if (visible.has(id) || age < REPORTED_RETENTION_MS) kept.push([id, Number.isFinite(when) ? when : 0]);
  }
  kept.sort((a, b) => a[1] - b[1]);
  const over = Math.max(0, kept.length - REPORTED_CAP);
  const out = {};
  for (const [id, when] of kept.slice(over)) out[id] = ISO(when);
  return out;
}

/**
 * One pass. `jobs` is what the panel serves (/api/jobs); `store` is the job store the panel persists
 * (jobs.json). `ownerOf(job)` is the panel's resolver (Assistant#sentryOwnerOf): the owner of the run as the
 * board records it, or null when nothing on the board can say. Absent, every line says "owner unknown" - a sweep
 * with no resolver must not fall back to Assistant #1, which is the defect the label exists to end.
 *
 * Returns the lines to report, the same alerts as ITEMS (run id, line, owner, thread and run id, so the caller can
 * deliver each one to its owner without parsing the text) and the state to persist if - and only if - they are
 * delivered.
 *
 * @returns {{alerts: string[], items: object[], state: object, counts: {failed: number, live: number, history: number, secondGeneration: number}}}
 */
export function sweepBoard({ jobs = [], store = null, state = null, now = Date.now(), longRunMinutes = LONG_RUN_MINUTES_DEFAULT, ownerOf = null, bootedAt = null } = {}) {
  const prev = normalizeWatchState(state);
  const list = (Array.isArray(jobs) ? jobs : []).filter((j) => j && typeof j === "object");
  const visible = new Set(list.map((j) => String(j.id == null ? "" : j.id)).filter(Boolean));
  const byId = new Map();
  for (const job of list) {
    const id = String(job.id == null ? "" : job.id).trim();
    if (id) byId.set(id, job);
  }
  const held = store == null ? null : jobStoreIds(store);
  const reported = pruneReported(prev.reported, visible, now);
  const alerts = [];
  const items = [];
  const counts = { failed: 0, live: 0, history: 0, secondGeneration: 0 };

  // A resolver that throws, or answers something that is not an assistant id, is a resolver that cannot tell:
  // "owner unknown" is the honest line, and it must not take the whole pass down with it.
  const ownerFor = (job) => {
    if (typeof ownerOf !== "function") return null;
    try {
      return String(ownerOf(job) || "").trim() || null;
    } catch {
      return null;
    }
  };
  const item = (job, id, kind, line, owner) => ({
    id,
    kind,
    line,
    owner,
    thread: job?.thread == null ? null : String(job.thread),
    runId: job?.runId == null ? null : String(job.runId),
  });

  for (const job of list) {
    const id = String(job.id == null ? "" : job.id).trim();
    if (!id) continue;
    const status = String(job.status || "").toLowerCase();
    const endedAt = job.endedAt || null;
    // The store's own silence is only a fact when a store was handed in: a caller with no store path cannot
    // claim a run is gone, and guessing "gone" here would silence real failures.
    const gone = held ? !held.has(id) : false;

    if (status === "running") {
      if (endedAt) continue;
      const owner = ownerFor(job);
      const line = longRunLine(job, now, longRunMinutes, owner, bootedAt);
      if (line) {
        alerts.push(line);
        items.push(item(job, id, "longrun", line, owner));
      }
      continue;
    }
    if (!FAILED_STATUS.has(status)) continue;
    counts.failed += 1;
    const owner = ownerFor(job);

    // SECOND GENERATION: the run that died was a watchdog alert. The run the chain is really about was reported
    // when the alert that woke this one was announced, so there is nothing new to say - and saying it is what
    // grew the chain. The id is recorded so no later pass asks again: a link whose origin is already reported,
    // whose origin is itself a failed run the feed still holds (its own line says it), or which quotes itself, is
    // silent. A link whose origin the board has never reported carries the ORIGIN's id, never the prompt's chain.
    const subject = watchdogSubjectOf(job);
    if (subject) {
      counts.secondGeneration += 1;
      const origin = watchdogOriginOf(job, byId) || subject;
      const originJob = byId.get(origin) || null;
      const originFails = Boolean(originJob) && FAILED_STATUS.has(String(originJob.status || "").toLowerCase());
      if (reported[id] || reported[origin] || origin === id || originFails) {
        if (Number(now) > 0) reported[id] = ISO(now);
        continue;
      }
      if (Number(now) > 0) reported[id] = ISO(now);
      if (Number(now) > 0) reported[origin] = ISO(now);
      const line = failedLine(job, { carries: origin, owner });
      alerts.push(line);
      items.push(item(job, id, "failed", line, owner));
      continue;
    }

    // LIVE: the store holds it and nothing has stamped its end. It is failing now, and every pass says so.
    if (!endedAt && !gone) {
      counts.live += 1;
      const line = failedLine(job, { owner });
      alerts.push(line);
      items.push(item(job, id, "failed", line, owner));
      continue;
    }

    // HISTORY: it ended, or the board has no record of it. One report, then never again.
    counts.history += 1;
    if (reported[id]) continue;
    if (Number(now) > 0) reported[id] = ISO(now);
    const line = failedLine(job, { gone, ended: Boolean(endedAt), owner });
    alerts.push(line);
    items.push(item(job, id, "failed", line, owner));
  }

  return { alerts, items, state: { ...prev, reported }, counts };
}

/**
 * THE IDLE QUEUE'S OWN PASS (`lib/idle-queue.js`). The board's three run classes above can never answer "this
 * assistant has queued work and nothing running": a queue makes no events, so nothing settles, nothing fails and
 * nothing goes long. This is the fourth trigger, asked once per watchdog pass on the same clock and stored in the
 * same state file.
 *
 * It answers the DIRECTIVES the panel should say (one per assistant that has been idle past the window with a
 * queued set nobody has nudged yet) and the ONE aggregate CARD for the rows parked on a person or a permission.
 * The card is the reader's alone: no assistant is messaged, woken or mentioned for it, which is the hard rule the
 * module's header carries.
 *
 * `state` is the previous pass's document (what `sweepBoard` returned, or the file). The state it answers with is
 * the whole document with the two idle books replaced, so the caller writes ONE file and neither pass can lose the
 * other's memory.
 *
 * @returns {{directives: object[], card: object|null, offers: object[], skipped: object[], state: object, counts: object}}
 */
export function sweepIdleQueues({
  queues = [],
  jobs = [],
  state = null,
  now = Date.now(),
  minutes = IDLE_QUEUE_MINUTES,
  ownerOf = null,
  nameOf = null,
} = {}) {
  const prev = normalizeWatchState(state);
  const result = idleQueueSweep({ queues, jobs, state: prev, now, minutes, ownerOf, nameOf });
  return {
    directives: result.directives,
    card: result.card,
    offers: result.offers,
    skipped: result.skipped,
    counts: result.counts,
    state: { ...prev, idle: result.idle, parked: result.parked },
  };
}

/** What the panel's assistant is handed. The prefix and the ` | ` join are what the reader has been reading. */
export function announceText(alerts, { cap = 1200, prefix = "Watchdog: " } = {}) {
  const text = `${prefix}${(Array.isArray(alerts) ? alerts : []).filter(Boolean).join(" | ")}`;
  return text.length > cap ? text.slice(0, Math.max(0, cap - 1)) : text;
}

/** The saved state, and the read error when there was one worth saying (a missing file is a first run). */
export function readWatchState(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { state: normalizeWatchState(null), error: null, exists: false };
    return { state: normalizeWatchState(null), error: String((err && err.message) || err), exists: false };
  }
  try {
    return { state: normalizeWatchState(JSON.parse(text)), error: null, exists: true };
  } catch (err) {
    return { state: normalizeWatchState(null), error: `could not read ${file}: ${String((err && err.message) || err)}`, exists: true };
  }
}

/** Write the state beside the panel's own state files, through a temporary name so a crash cannot leave half. */
export function writeWatchState(file, state) {
  const doc = normalizeWatchState(state);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return doc;
}
