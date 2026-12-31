// lib/idle-queue.js - the idle queue: an assistant holding QUEUED rows with nothing of its own running, and the
// rows that must never ping anybody.
//
// THE DEFECT THIS FILE EXISTS FOR. Every trigger this board had was about a RUN. The watchdog reports a long run,
// the sentry reports a stalled one (`quiet`) and an exited one (`exited`), and a queue sweep is armed by a run
// SETTLING - and a settle is a door that opens only when something ends. An assistant that has never been started,
// or whose last run has ended, therefore sits with a full queue and no clock at all: measured on 2026-12-31, one
// assistant held 21 queued rows with nothing running for 45 minutes and the board said nothing, so the reader
// poked it by hand. `lib/assistant/wakes.js`'s queue cadence is the in-process twin of this rule and it can only
// speak from inside the panel's own sentry; this file is the same question asked by the WATCHDOG, which runs from
// outside a turn (`tools/panel-watch.mjs`).
//
// IT IS A NUDGE, NEVER A START. An auto-start from a watcher is the one thing this panel exists to prevent: it
// would bypass the lane check (a row's files may be held by a live run) and the one-worker-per-tree rule, and the
// duplicate it produced would write the same files as the run it raced. So this module produces WORDS and never a
// run: the directive names the idle assistant, the rows it could start and the two checks it owes before it starts
// one, and the assistant starts or parks in its own turn, through the Director's own send door.
//
// THE TRIGGER, exactly: an assistant with at least one row in state `queued` AND zero live worker runs of its own
// for IDLE_QUEUE_MINUTES continuous minutes fires ONE directive. `parked`, `ready` and `done` are not queued work.
// The window is measured from the last moment a live run of that assistant was SEEN (or, for an assistant first
// seen idle, from that first sighting), so the clock can only ever be too late, never too early. The debounce is
// per IDLE EPISODE: one directive until the assistant starts something (a live run ends the episode) or its
// queued set changes (a new row is new news). Without that, a ten-minute watchdog becomes a metronome.
//
// THE ESCALATION, which is the reader's ruling of 2026-12-31 and the reason this file changed: a nudge when a run
// has just ended, nothing else of that assistant is running and queued work remains is DESIRED - it is the queue
// gap the trigger exists for - but the SAME queued set must not cost a line per gap forever. So the episode
// debounce above is the first rung, and an unchanged set is nudged again only on a NAMED LADDER
// (IDLE_NUDGE_LADDER_MINUTES, 10 -> 30 -> 120 -> 720 minutes, then a day), counted per set key in the book. A row
// held all day therefore costs a handful of lines, not one per run. Any CHANGE to the set key (a row added, or one
// closed) resets the ladder and nudges at once, because a changed set is the case the trigger exists for.
//
// THE STATED HOLD: a row may say `HELD FOR <duration>` with its reason (in its title, its reason, its detail or a
// `heldFor` field). While that hold runs, NO directive goes out for the set that contains the row, whatever the
// ladder says; the tick that reads it past its expiry CLEARS it and nudges once. The duration is anchored at the
// first tick that saw it and kept in the book, so a row that keeps saying the same words is one hold rather than a
// rolling one, and the reason is never carried into any payload (it is prose that may name a person).
//
// THE HARD RULE ABOUT HUMANS, which is the point of the reader's warning: a row parked on a PERSON or on a
// PERMISSION must never generate a ticket, a GitHub comment, a Jira update or an @-mention - not from this
// watcher, not from any later one. Those rows are skipped by the idle trigger (they are not `queued`) and are
// instead OFFERED TO THE READER in ONE aggregate card: each row, what it waits on, and how long it has waited,
// with the three actions the reader has (leave parked / unpark / drop). The card is the reader's; nothing is said
// to the assistant, nobody is woken, and no name of a person is ever carried into any output of this module - a
// person-class row is labelled `a person`, so a name cannot leak into a turn, a log line or a card by accident.
//
// THE CLASS IS READ FROM THE PARK REASON'S OWN SHAPE, never from a preference: a permission id (`rw_...`), a
// ticket reference (`SR-241692`, `ABC-123`) or a person. An UNCLASSIFIABLE park is classed as a PERSON, because the
// safe error here is silence: a park wrongly called a person costs one card the reader can ignore, while a park
// wrongly called a row costs a person being pinged by a machine.
//
// WHAT THIS FILE DOES NOT DECIDE. It never writes a queue, never checks whether an unpark is allowed, and never
// talks HTTP. It answers two things - the directives to send and the card to offer - and the watchdog owns the
// clock and the delivery.
import { normHold, holdIsTestable } from "./assistant/queue-hold.js";
// The board's ONE live-run vocabulary. A run that is live is a run whose turn the panel is still holding, and that
// is exactly what makes an assistant not idle: `running`, `starting` or `waiting` (lib/live-status.js).
import { isLiveJobStatus } from "./live-status.js";

/** The window, named once. Ten minutes: long enough that a run just ending is not raced, short enough that a queue
 *  does not sit through a working session. The reader's number to tune, and the watchdog's default. */
export const IDLE_QUEUE_MINUTES = 10;

/** The escalation for an UNCHANGED queued set, in minutes, one named export beside the window so the reader tunes
 *  two numbers rather than reading a rule. The first rung is the window itself: a set is nudged once it has been
 *  idle ten minutes, then again thirty minutes after that directive went unanswered, then two hours, then twelve.
 *  Past the last rung the wait is IDLE_NUDGE_CAP_MINUTES, so a row held for a week costs a handful of lines. */
export const IDLE_NUDGE_LADDER_MINUTES = [10, 30, 120, 720];

/** The longest an escalating re-nudge may wait: a day. The cap, not a rung, so the ladder can be shortened without
 *  changing the ceiling. */
export const IDLE_NUDGE_CAP_MINUTES = 24 * 60;

/** How old a recorded idle start may be before it is a state file that has been sitting rather than an episode:
 *  seven days. Past it the clock is re-seeded, because a nudge whose reason is "idle 99999 min" is not evidence of
 *  anything and the queue has certainly been read by a person in that time. */
export const IDLE_EPISODE_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** The longest a stated hold may run: the same seven days. A hold is a person's "leave this alone for now", and a
 *  typo that parked a queue for a month is the failure a bound prevents; past it the clock re-seeds as usual. */
export const IDLE_HOLD_MAX_MS = IDLE_EPISODE_MAX_MS;

/** The one state that is queued WORK. A parked, ready or done row is not work nobody has started. */
export const QUEUED_STATE = "queued";

/** The states a parked offer may come from. Only `parked` rows are ever offered to the reader. */
export const PARKED_STATE = "parked";

/** The rule word this module's outputs are filed under (journal kinds, the alert key, the card's rule). */
export const IDLE_QUEUE_RULE = "idlequeue";

/** What the Director's own door prefixes a message with. ASCII only: the panel's prose never carries a long dash. */
export const DIRECTIVE_PREFIX = "[Director -> you] ";

/** The three actions the aggregate card offers, in the order the reader is offered them. */
export const OFFER_ACTIONS = ["leave parked", "unpark", "drop"];

/** A permission id, as the remote-write book mints them (`rw_...`, lib/remote-writes.js). */
const PERMISSION_ID = /\brw_[a-z0-9][a-z0-9_-]*/i;

/** A ticket reference: a Jira-style key or the SR/INC/CHG forms this board's rows quote. */
const TICKET_REF = /\b(?:[A-Z][A-Z0-9]{1,9}-\d{1,7}|(?:SR|INC|CHG|BUG)-?\d{3,7})\b/;

/** The words a park reason uses when the thing it waits on is a human being. */
const PERSON_WORDS =
  /\b(?:the reader|reader|a person|a human|someone|somebody|by hand|waiting (?:on|for) (?:a |the )?(?:person|human|reader)|needs? (?:a |the )?(?:person|human|reader)|ask(?:s|ed)? (?:the )?(?:reader|person|human)|manual|approval from)\b/i;

/** An @-mention, in any shape. Nothing this file emits may carry one. */
const AT_MENTION = /(^|\s)@[A-Za-z0-9][A-Za-z0-9._-]*/;

const clip = (text, max) => {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}...` : s;
};

const idOf = (row) => Number(row?.id) || 0;

/** Rows in state `queued`, oldest id first so a set key is stable. A row with no state is not queued work. */
export function queuedRows(tasks = []) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t && String(t.state || "") === QUEUED_STATE)
    .sort((a, b) => idOf(a) - idOf(b));
}

/** Parked rows, oldest id first. */
export function parkedRows(tasks = []) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t && String(t.state || "") === PARKED_STATE)
    .sort((a, b) => idOf(a) - idOf(b));
}

/**
 * What one parked row waits on, read from the park reason's own shape and its hold record.
 *
 * Answers `{kind, label, testable, value}`:
 *   permission  the hold is a permission record, or the reason quotes an `rw_...` id
 *   ticket      the reason or the hold names a ticket reference
 *   person      a person-shaped reason, a `manual` park, or ANY park this function cannot classify
 *   waiting     a hold the panel can test for itself (another row, a thread, a job, a path) - not a human wait,
 *               and not offered to the reader: the queue's own release rule ends those
 * `label` is what a card may print. It NEVER carries a person's name; the person class prints `a person`.
 */
export function classifyPark(row) {
  const reason = String(row?.reason || "").trim();
  const hold = normHold(row?.hold);
  const value = String(hold?.value || "").trim();
  const said = `${reason} ${value}`;
  if (hold?.kind === "permission" || PERMISSION_ID.test(said)) {
    const id = PERMISSION_ID.exec(said)?.[0] || value || "an unnamed permission";
    return { kind: "permission", label: `permission ${clip(id, 60)}`, testable: true, value: id };
  }
  if (PERSON_WORDS.test(reason)) return { kind: "person", label: "a person", testable: false, value: "" };
  if (hold?.kind === "manual") return { kind: "person", label: "a person", testable: false, value: "" };
  if (TICKET_REF.test(said)) {
    const ref = TICKET_REF.exec(said)?.[0] || "";
    return { kind: "ticket", label: `ticket ${clip(ref, 40)}`, testable: false, value: ref };
  }
  if (hold && holdIsTestable(hold)) return { kind: "waiting", label: `held by ${clip(value, 60)}`, testable: true, value };
  // THE SAFE ERROR IS SILENCE. Nothing here said what it waits on, so it is treated as a person: a card costs the
  // reader a glance, and a ping costs a person a machine's attention they never agreed to give.
  return { kind: "person", label: "a person", testable: false, value: "" };
}

/** One row -> the offer a card carries: which row, whose it is, what it waits on, and how long it has waited. */
export function offerOf(row, { assistantId = null, now = Date.now() } = {}) {
  const park = classifyPark(row);
  const since = Date.parse(String(row?.hold?.since || row?.createdAt || "")) || 0;
  const waitedMs = since > 0 ? Math.max(0, Number(now) - since) : 0;
  return {
    assistantId: assistantId || null,
    id: idOf(row),
    title: clip(row?.title || "a row", 90),
    blocker: { kind: park.kind, label: park.label },
    waitedMinutes: Math.round(waitedMs / 60_000),
    waited: waitedText(waitedMs),
    since: since > 0 ? new Date(since).toISOString() : null,
  };
}

/** How long a wait has been open, in the board's own words: `14 min`, `3h 12m`, `6d 4h`. */
export function waitedText(ms) {
  const minutes = Math.max(0, Math.round((Number(ms) || 0) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/** The lines one offer prints: the row, what it waits on, and how long it has waited. Never a person's name. */
export function offerLine(offer) {
  const who = offer.assistantId ? ` (${offer.assistantId})` : "";
  return `#${offer.id}${who} ${offer.title} - parked on ${offer.blocker.label} for ${offer.waited}`;
}

/**
 * The idle directive: the words a nudge is made of. It NAMES the assistant and the rows it could start, and it
 * says the two things the assistant owes before it starts one - so a turn woken by this cannot read the line as
 * permission to skip the lane check or to open a second worker in a tree that has one.
 */
export function directiveText({ assistantId = "", name = "", rows = [], idleMinutes = IDLE_QUEUE_MINUTES } = {}) {
  const who = String(name || assistantId || "this assistant");
  const list = (Array.isArray(rows) ? rows : []).map((r) => `#${idOf(r)} ${clip(r?.title || "a row", 70)}`);
  const more = list.length > 6 ? ` and ${list.length - 6} more` : "";
  return (
    `${DIRECTIVE_PREFIX}${who} has had nothing of its own running for ${Math.max(0, Math.round(Number(idleMinutes) || 0))} min ` +
    `and ${list.length} row${list.length === 1 ? " is" : "s are"} queued: ${list.slice(0, 6).join(", ")}${more}. ` +
    `This is a nudge, not a start - no worker was started for you. Read the queue, then start one row in your own turn ` +
    `after the lane check (the row's files against every live run) and the one-worker-per-tree check, or park it with ` +
    `the reason it waits on. A row parked on a person or on a permission is left alone: those are offered to the reader instead.`
  );
}

/**
 * The aggregate card: ONE offer listing every row parked on a person or on a permission, with what it waits on, how
 * long it has waited, and the three actions the reader has. Shaped like the panel's own clarify card - letters,
 * values and the queue write each press means - so a surface that already draws a card can draw this one without a
 * second vocabulary. `choices` is deliberately three: these are the reader's only three answers to a park, and the
 * fourth a clarify card carries ("nothing further") is what `leave parked` already is.
 */
export function parkedCard({ offers = [], now = Date.now() } = {}) {
  const list = (Array.isArray(offers) ? offers : []).filter((o) => o && o.id);
  if (!list.length) return null;
  const lines = list.map(offerLine);
  const key = `parked|${list.map((o) => `${o.assistantId || ""}#${o.id}:${o.blocker.kind}`).join("|")}`;
  return {
    kind: "clarify",
    rule: IDLE_QUEUE_RULE,
    key,
    at: new Date(Number(now) || Date.now()).toISOString(),
    title: `${list.length} row${list.length === 1 ? "" : "s"} parked on a person or a permission - nothing will start ${list.length === 1 ? "it" : "them"}, and nobody was pinged about ${list.length === 1 ? "it" : "them"}`,
    prompt:
      `${list.length === 1 ? "This row is" : "These rows are"} parked on a person or a permission, so no trigger in this panel will ` +
      `ever start ${list.length === 1 ? "it" : "them"} and no worker was told about ${list.length === 1 ? "it" : "them"}:\n` +
      `${lines.join("\n")}\n` +
      `Leave ${list.length === 1 ? "it" : "them"} parked, unpark ${list.length === 1 ? "it" : "them"} to queued, or drop ${list.length === 1 ? "it" : "them"}.`,
    rows: list,
    actions: [...OFFER_ACTIONS],
    choices: [
      { letter: "A", value: "leave parked", label: "leave parked - it stays as it is and nothing runs", write: null },
      {
        letter: "B",
        value: "unpark",
        label: "unpark - move the row to queued so a turn can start it",
        write: { action: "state", state: QUEUED_STATE },
      },
      { letter: "C", value: "drop", label: "drop - delete the row from the queue", destructive: true, write: { action: "delete" } },
    ],
  };
}

/** The set key a directive is debounced on: the assistant and the ids it would start. Order is the row id. */
export function queuedSetKey(assistantId, rows = []) {
  const ids = (Array.isArray(rows) ? rows : []).map((r) => idOf(r)).filter(Boolean);
  return `${assistantId || ""}|${ids.join(",")}|${ids.length}`;
}

/**
 * How long the next directive for an UNCHANGED set must wait, in minutes, given how many directives have already
 * gone unanswered for it. `nudges` is that count, so 0 is the first directive and gets the window itself; 1 waits
 * the second rung, and so on until the ladder is spent and the cap (a day) applies. Total over any input: a caller
 * cannot make this answer a negative wait or a NaN.
 */
export function ladderWaitMinutes(nudges) {
  const n = Math.max(0, Math.trunc(Number(nudges) || 0));
  return n < IDLE_NUDGE_LADDER_MINUTES.length ? IDLE_NUDGE_LADDER_MINUTES[n] : IDLE_NUDGE_CAP_MINUTES;
}

/** The book's escalating record for one set: `{key, nudges, lastAt}`. null for anything that is not one, so a hand
 *  edited state file reads as "no ladder" (one extra directive, never a stalled clock). */
export function normalizeLadder(raw) {
  if (!raw || typeof raw !== "object") return null;
  const key = raw.key == null ? null : String(raw.key);
  if (!key) return null;
  const lastAt = Number(raw.lastAt);
  const nudges = Number(raw.nudges);
  return {
    key,
    nudges: Number.isFinite(nudges) && nudges > 0 ? Math.trunc(nudges) : 0,
    lastAt: Number.isFinite(lastAt) && lastAt > 0 ? lastAt : 0,
  };
}

/** The book's stated holds: `{<row id>: {until, since, said, expiredAt}}`, epoch ms. Entries that name no expiry are
 *  dropped rather than guessed at, and `expiredAt` is a TOMBSTONE: a hold that has run out is never re-anchored by
 *  the same words still sitting on the row, so the ladder resumes instead of the hold starting again. */
export function normalizeHolds(raw) {
  const out = {};
  const source = raw && typeof raw === "object" ? raw : {};
  for (const [id, record] of Object.entries(source)) {
    const rowId = Number(id);
    if (!Number.isFinite(rowId) || rowId <= 0 || !record || typeof record !== "object") continue;
    const until = Number(record.until);
    if (!Number.isFinite(until) || until <= 0) continue;
    const since = Number(record.since);
    const expiredAt = Number(record.expiredAt);
    out[String(Math.trunc(rowId))] = {
      until,
      since: Number.isFinite(since) && since > 0 ? since : 0,
      said: clip(record.said || "", 40),
      expiredAt: Number.isFinite(expiredAt) && expiredAt > 0 ? expiredAt : 0,
    };
  }
  return out;
}

/** A stated hold's own words: `HELD FOR 2 days`, `held for 90 min`, `HELD FOR 1.5 hours`. Only the duration is ever
 *  read, and only the duration is ever echoed: the reason beside it is the row's prose and is not carried. */
const HELD_FOR = /\bHELD\s+FOR\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|min|m|hours?|hrs?|hr|h|days?|d|weeks?|w)\b/i;
const HOLD_UNIT_MINUTES = {
  m: 1,
  min: 1,
  mins: 1,
  minute: 1,
  minutes: 1,
  h: 60,
  hr: 60,
  hrs: 60,
  hour: 60,
  hours: 60,
  d: 1440,
  day: 1440,
  days: 1440,
  w: 10080,
  week: 10080,
  weeks: 10080,
};

/**
 * What one queued row SAYS about being held, or null. Answers `{said, minutes, until, clamped}`: `said` is the
 * normalised phrase (safe to print), `until` is epoch ms measured from `now` for a hold the caller has not recorded
 * yet, and `clamped` says the duration was longer than IDLE_HOLD_MAX_MS and was bounded to it.
 *
 * The phrase is read from the row's own prose - its title, its reason, its detail, a note - or from a `heldFor`
 * field that carries the duration alone. A row that says nothing about a hold answers null, which is every row on
 * the board today.
 */
export function statedHoldOf(row, { now = Date.now() } = {}) {
  const fields = ["title", "reason", "detail", "note", "notes"].map((f) => String(row?.[f] ?? "")).filter(Boolean);
  const dedicated = String(row?.heldFor ?? "").trim();
  if (dedicated) fields.push(/^held\s+for\b/i.test(dedicated) ? dedicated : `HELD FOR ${dedicated}`);
  const m = HELD_FOR.exec(fields.join(" | "));
  if (!m) return null;
  const amount = Number(m[1]);
  const unit = String(m[2]).toLowerCase();
  const minutes = Math.round(amount * (HOLD_UNIT_MINUTES[unit] || 0));
  if (!Number.isFinite(amount) || amount <= 0 || !(minutes > 0)) return null;
  const at = Number(now) || Date.now();
  const wantMs = minutes * 60_000;
  const heldMs = Math.min(wantMs, IDLE_HOLD_MAX_MS);
  return {
    said: clip(`HELD FOR ${m[1]} ${unit}`, 40),
    minutes: Math.round(heldMs / 60_000),
    until: at + heldMs,
    clamped: wantMs > IDLE_HOLD_MAX_MS,
  };
}

/** One assistant's queue, however a caller shaped it: `{assistantId, tasks}`, a bare task list, or an id-keyed map. */
export function normalizeQueues(queues) {
  const out = [];
  const push = (assistantId, tasks) => {
    const id = String(assistantId || "").trim();
    if (!id) return;
    if (out.some((q) => q.assistantId === id)) return;
    out.push({ assistantId: id, tasks: Array.isArray(tasks) ? tasks.filter((t) => t && typeof t === "object") : [] });
  };
  if (Array.isArray(queues)) {
    for (const entry of queues) {
      if (!entry || typeof entry !== "object") continue;
      if (Array.isArray(entry.tasks)) push(entry.assistantId, entry.tasks);
    }
  } else if (queues && typeof queues === "object") {
    for (const [id, value] of Object.entries(queues)) {
      if (Array.isArray(value)) push(id, value);
      else if (Array.isArray(value?.tasks)) push(id, value.tasks);
    }
  }
  return out;
}

/** Which assistants have a live run right now, from the board's own owner resolution. A run with no owner counts
 *  for nobody: an unknown owner must never be read as "idle", because that would nudge an assistant that is working. */
export function liveOwners(jobs = [], ownerOf = null) {
  const owners = new Set();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job || typeof job !== "object") continue;
    if (job.endedAt || !isLiveJobStatus(job.status)) continue;
    if (typeof ownerOf !== "function") continue;
    let owner = null;
    try {
      owner = String(ownerOf(job) || "").trim();
    } catch {
      owner = null;
    }
    if (owner) owners.add(owner);
  }
  return owners;
}

/**
 * One pass over every queue. Answers `{directives, card, idle, parked, skipped, counts}`:
 *
 *   directives  one per assistant that has been idle past the window with queued work, and whose queued SET has not
 *               already been nudged in this episode, and whose ladder says the next nudge for that set is due
 *   card        ONE aggregate card for every row parked on a person or a permission, when that set is new
 *   idle        the book to store (`{<assistantId>: {since, key, ladder, holds}}`): `since` and the ladder's `lastAt`
 *               are epoch ms, `ladder` is `{key, nudges, lastAt}` for the set last nudged, and `holds` is the stated
 *               `HELD FOR` records by row id
 *   parked      the card's own book (`{key, at}`), so the same set is offered once
 *   skipped     why a queue produced nothing, for the pass's own evidence
 *
 * `state` is the previous run's book, so the clock, the escalation and the holds survive a watchdog restart. Nothing
 * here reads a file or starts a run.
 */
export function idleQueueSweep({
  queues = [],
  jobs = [],
  state = null,
  now = Date.now(),
  minutes = IDLE_QUEUE_MINUTES,
  ownerOf = null,
  nameOf = null,
} = {}) {
  const at = Number(now) || Date.now();
  const windowMs = Math.max(1, Number(minutes) || IDLE_QUEUE_MINUTES) * 60_000;
  const lists = normalizeQueues(queues);
  const live = liveOwners(jobs, ownerOf);
  const prev = state && typeof state === "object" ? state : {};
  const books = prev.idle && typeof prev.idle === "object" ? prev.idle : {};
  const parkedBook = prev.parked && typeof prev.parked === "object" ? prev.parked : {};
  const directives = [];
  const skipped = [];
  const idle = {};
  const counts = { assistants: lists.length, idle: 0, queued: 0, offers: 0, parked: 0 };

  for (const { assistantId, tasks } of lists) {
    const queued = queuedRows(tasks);
    counts.queued += queued.length;
    const entry = books[assistantId] && typeof books[assistantId] === "object" ? books[assistantId] : null;
    if (live.has(assistantId)) {
      // A live run is the clock, and it ENDS the episode: the next idle stretch starts from this sighting, so the
      // entry is written (with no directive key) rather than dropped. Dropping it would restart the window from
      // whatever pass first saw the assistant quiet, which can be minutes after the run actually ended. The run is
      // NOT a change of set, so the escalation and any stated hold travel through it untouched: a busy assistant
      // must not be able to reset the ladder simply by landing something.
      idle[assistantId] = {
        since: at,
        key: null,
        ladder: normalizeLadder(entry?.ladder),
        holds: normalizeHolds(entry?.holds),
      };
      skipped.push({ assistantId, why: "a live run of its own", rows: [] });
      continue;
    }
    if (!queued.length) {
      skipped.push({ assistantId, why: "no queued row (parked, ready and done are not queued work)", rows: [] });
      continue;
    }
    // A `since` older than the retention window is not an episode, it is a state file that has been sitting: the
    // board was restarted, the clock was wrong, or the field was hand-edited. Re-seed it rather than nudge on a
    // number nobody can explain, and say why in the pass's own evidence.
    const rawSince = Number(entry?.since);
    const stale = Number.isFinite(rawSince) && rawSince > 0 && at - rawSince > IDLE_EPISODE_MAX_MS;
    const since = Number.isFinite(rawSince) && rawSince > 0 && !stale ? rawSince : at;
    if (stale) skipped.push({ assistantId, why: `its recorded idle start is older than ${IDLE_EPISODE_MAX_MS / 86_400_000} days, so the clock restarted`, rows: [] });
    const key = queuedSetKey(assistantId, queued);

    // THE STATED HOLD, read before any clock is consulted: a row somebody wrote `HELD FOR <duration>` on silences
    // the whole set it belongs to, because that is what a person holding work means. The record's `until` is the
    // book's, never a fresh anchor from the same words, so the hold runs its stated length ONCE; a phrase that
    // changed is a new hold, and the tick that reads an expiry clears the record and lets the directive out.
    const heldBook = normalizeHolds(entry?.holds);
    const holds = {};
    let held = null;
    let cleared = null;
    for (const r of queued) {
      const id = idOf(r);
      if (!id) continue;
      const stated = statedHoldOf(r, { now: at });
      if (!stated) continue;
      const known = heldBook[String(id)] || null;
      if (known && known.said === stated.said) {
        // THE SAME WORDS ARE ONE HOLD. The record's own `until` is the only authority: an expired one is a
        // tombstone that keeps the row from holding again (the row still says the phrase), and a live one holds.
        if (known.expiredAt) {
          holds[String(id)] = known;
        } else if (known.until <= at) {
          holds[String(id)] = { ...known, expiredAt: at };
          cleared = cleared || { id, until: known.until, said: known.said };
        } else {
          holds[String(id)] = known;
          held = held || { id, until: known.until, said: known.said };
        }
        continue;
      }
      // No record, or a phrase that CHANGED: a new hold, anchored on the tick that read it.
      const record = { until: stated.until, since: at, said: stated.said, expiredAt: 0 };
      holds[String(id)] = record;
      held = held || { id, until: record.until, said: record.said };
    }
    if (cleared) {
      skipped.push({
        assistantId,
        why: `its hold on #${cleared.id} (${cleared.said.toLowerCase()}) ran out at ${new Date(cleared.until).toISOString()}, so the clock starts again`,
        rows: queued.map(idOf),
      });
    }
    // The episode key and the ladder are dropped by the tick that reads an expiry, so the directive goes out on that
    // tick instead of being suppressed by the very debounce the hold was standing in front of.
    const episodeKey = cleared ? null : entry?.key || null;
    let ladder = cleared ? null : normalizeLadder(entry?.ladder);
    idle[assistantId] = { since, key: episodeKey, ladder, holds };
    const idleMinutes = Math.max(0, Math.floor((at - since) / 60_000));
    if (held) {
      skipped.push({
        assistantId,
        why: `#${held.id} is ${held.said.toLowerCase()} until ${new Date(held.until).toISOString()}, so this queued set is not nudged`,
        rows: queued.map(idOf),
      });
      continue;
    }
    if (at - since < windowMs) {
      skipped.push({ assistantId, why: `idle ${idleMinutes} min, under the ${Math.round(windowMs / 60_000)} min window`, rows: queued.map(idOf) });
      continue;
    }
    counts.idle += 1;
    if (episodeKey === key) {
      skipped.push({ assistantId, why: "one directive already went out for this queued set", rows: queued.map(idOf) });
      continue;
    }
    // THE LADDER, which is the second rung and the reader's backstop: an unchanged set that a live run has just
    // released from the episode debounce is nudged again only when the wait its own count has earned has elapsed.
    // A set whose KEY changed matched nothing here, so a row added or closed still nudges at once and starts afresh.
    const sameSet = ladder && ladder.key === key ? ladder : null;
    const waitMinutes = ladderWaitMinutes(sameSet ? sameSet.nudges : 0);
    const nextAt = sameSet ? sameSet.lastAt + waitMinutes * 60_000 : 0;
    if (sameSet && at < nextAt) {
      skipped.push({
        assistantId,
        why:
          `one directive already went out for this queued set (${sameSet.nudges} unanswered so far), so the next one waits ` +
          `${waitMinutes} min on the ladder (${IDLE_NUDGE_LADDER_MINUTES.join(", ")} min, then ${IDLE_NUDGE_CAP_MINUTES}) ` +
          `and is not due before ${new Date(nextAt).toISOString()}`,
        rows: queued.map(idOf),
      });
      continue;
    }
    const nudges = (sameSet ? sameSet.nudges : 0) + 1;
    ladder = { key, nudges, lastAt: at };
    idle[assistantId] = { since, key, ladder, holds };
    const name = typeof nameOf === "function" ? String(nameOf(assistantId) || "") : "";
    directives.push({
      assistantId,
      key,
      rows: queued.map((r) => ({ id: idOf(r), title: clip(r?.title || "a row", 90) })),
      idleMinutes,
      nudges,
      waitMinutes,
      text: directiveText({ assistantId, name, rows: queued, idleMinutes }),
      at: new Date(at).toISOString(),
    });
  }

  // THE READER'S CARD. Every parked row of the whole board, whatever its assistant's queued set says, because a
  // park is exactly the row no trigger may touch. Rows the panel can test for itself (`waiting`) are left out:
  // the queue's own release rule ends those, and offering them would ask the reader to decide a row that is
  // already decided by a tick.
  const offers = [];
  for (const { assistantId, tasks } of lists) {
    for (const row of parkedRows(tasks)) {
      counts.parked += 1;
      const park = classifyPark(row);
      if (park.kind === "waiting") continue;
      offers.push(offerOf(row, { assistantId, now: at }));
    }
  }
  const card = offers.length ? parkedCard({ offers, now: at }) : null;
  const parked = card ? { key: card.key, at: card.at } : {};
  const cardDue = Boolean(card) && parkedBook.key !== card.key;
  counts.offers = offers.length;

  return {
    directives,
    card: cardDue ? card : null,
    offers: cardDue ? card.rows : [],
    idle,
    parked,
    skipped,
    counts,
  };
}

/** Whether a string carries the one thing this module may never emit: an @-mention. Used by the tests, and by the
 *  watchdog before it hands a line on, so a later edit cannot quietly reintroduce one. */
export function carriesMention(text) {
  return AT_MENTION.test(String(text == null ? "" : text));
}
