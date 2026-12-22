// THE COMMAND AUDIT STORE: one durable record per action line an assistant turn wrote, journalled BEFORE the
// panel acts on it and reconciled AFTER the harvest by reading the stores back.
//
// WHY THIS IS A STORE OF ITS OWN. The panel's per-turn ledger (./audit.js) counts a turn's lines and compares the
// counts, but it is gated on the `commandAudit` setting (off by default), it lives inside assistant.json, and its
// "applied" is the outcome the carrying code reports. A route that answers `ok: true` and drops a field, and a
// SPAWN line that produces no job at all, both read as carried out to that ledger. This store is always on and it
// never trusts a reply: every line is judged against the store it was meant to change.
//
// THE LIMIT, STATED HERE BECAUSE THE CODE CANNOT COVER IT: a line lost to a restart BEFORE the harvest parses the
// turn never reaches this module, so nothing on the panel side can audit it. The audit covers the
// accepted-but-not-applied class, which is the one this board keeps hitting: the panel read the line, acted (or
// believed it acted), and the store says otherwise.
//
// THE SHAPE. One entry per command line:
//
//   { id, assistantId, thread, runId, turn, verb, raw, parsed, at, lineIndex, occurrence, baseline,
//     state, field, showed, reason, reconciledAt, alertedAt, warnedAt }
//
// `id` is a hash of the turn, the verb, the line's occurrence among that verb's lines and the raw text. A
// re-harvest of the same stored turn parses the same text in the same order, so it computes the same id and
// `journal` returns the existing entry instead of a duplicate.
//
// `state` is one of:
//   pending     journalled, not reconciled yet
//   applied     the store the line was meant to change holds the change
//   refused     the panel's own journal records a refusal for this line, with its reason
//   unverified  the reader itself failed, so NOTHING was learned about the line; `showed` carries the error
//   unresolved  a SPAWN-family line whose CUT has not answered yet: the store holds nothing for it, the cut window
//               is still open, and it is read again (`cutReads`/`cutReadAt`). No card, no wake, no re-issue - see
//               the section on the cut's own clock below. It becomes MISSING only when the window closes.
//   MISSING     the panel accepted the line and the reader ran clean, and the store does not hold the change
//
// A line the grammar could not read is journalled `parsed: null` and `state: refused` with the parser's own reason:
// nothing was ever going to be done with it, so calling it MISSING would be a false alarm. A line that parses and
// then fails is MISSING, and `showed` quotes exactly what the store reads instead.
//
// UNRESOLVED IS NOT A VERDICT ABOUT THE LINE, IT IS A VERDICT ABOUT THE CLOCK (queue row 1177). A SPAWN's job
// registers two to several minutes after its turn, so a store read a minute in finds nothing while a worker is
// already cutting. Calling that line dropped told a careful author to write it again, and a second line is a second
// worker on the same row and files - the one-live-agent failure the panel exists to prevent. So the store read is
// repeated over SPAWN_CUT_WINDOW_MS (lib/spawn-check.js) and answers `unresolved` in between; only a window that has
// closed with the store still holding nothing is a drop, and only then does the notice say "nothing was started".
//
// UNVERIFIED IS NOT A VERDICT ABOUT THE LINE, IT IS A VERDICT ABOUT THE READER (queue row 1085). The reconciler
// used to record its own crash as MISSING, and MISSING is the state that tells the author "the store does not hold
// it - re-issue it or correct it". Of 600 audited entries on 2026-12-14, 178 carried the literal error "the
// reconciliation threw spawn is not defined" (175 of them TODO lines), and the audit's own note from 2026-12-10
// 16:55 records four TODO writes reported as lost that were in todos.json all along. A checker that mis-reports
// manufactures the duplicates it exists to prevent, so a reader failure is now its own state: it names the error,
// it raises no MISSING card, it prints no re-issue instruction, and the entry stays re-tryable.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { spawnInHold } from "../spawn-in-hold.js";
// THE ROW A RAW LINE NAMED, read leniently: the same reader the wake uses, so the refusal check and the notice agree
// on which row a line answered.
import { rowIdNamed } from "../spawn-dropped.js";
// THE CUT'S OWN CLOCK (queue row 1177): a SPAWN line is judged by reading the job store back, and the store fills
// two to several minutes after the turn. The window, the reread clock and the four-place matcher live in
// lib/spawn-check.js, beside the cut's other checks, so the audit and the board cannot hold two clocks.
import { SPAWN_CUT_REREAD_MS, SPAWN_CUT_WINDOW_MS, cutRunOfSpawn, refusalAnswersRow, refusalSentenceOf, refusedRunOfSpawn, rowCutOfLine, rowIsClosed, spawnCutWindowOpen } from "../spawn-check.js";

export const COMMAND_AUDIT_VERSION = 1;
// Enough history for a day of a busy director plus the watchdog's restart window, small enough that the file is
// not a log. The cap applies on read and on write, the same way every other store in this panel does it.
export const COMMAND_AUDIT_CAP = 600;
// The raw line is the line the warning quotes. A SPAWN brief may be 20,000 characters; the store keeps the head
// and says it was cut, because a warning needs the line, not the worker's whole brief.
export const COMMAND_AUDIT_RAW_CAP = 4000;

export const COMMAND_AUDIT_VERBS = Object.freeze([
  "to",
  "watch",
  "note",
  "initiativeNote",
  "spawn",
  "spawnIn",
  "rule",
  "charter",
  "restart",
  "todo",
  "queue",
  "message",
  "answer",
]);

export const COMMAND_AUDIT_STATES = Object.freeze(["pending", "applied", "refused", "unverified", "unresolved", "MISSING"]);

// The states a later reconcile may judge again. `unverified` is here on purpose: the line was never judged, so the
// read is not final and the next pass - a re-harvest, or the sentry - gets another go at it. `unresolved` is the
// same shape for a SPAWN-family line: its cut has not answered, so the store read is repeated until the cut window
// closes (queue row 1177).
export const COMMAND_AUDIT_RETRYABLE = Object.freeze(["pending", "unverified", "unresolved"]);

const oneLine = (value, cap = COMMAND_AUDIT_RAW_CAP) => {
  const text = String(value ?? "").replace(/\r?\n/g, " ").trim();
  return text.length > cap ? `${text.slice(0, cap - 1)}...` : text;
};

const normPath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

const atMs = (value) => {
  const n = Date.parse(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
};

const idOf = (entry) =>
  createHash("sha1")
    .update(`${String(entry.turn || "")}\u0000${String(entry.verb || "")}\u0000${Number(entry.occurrence) || 0}\u0000${String(entry.raw || "")}`)
    .digest("hex")
    .slice(0, 20);

export function commandAuditId(entry = {}) {
  return idOf(entry);
}

// One entry, trusted no further than its shape. A file written by a newer build may carry fields this build does
// not know; they are dropped, not carried, so a state file cannot smuggle a second vocabulary in.
function pickEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const verb = String(raw.verb || "").trim();
  if (!COMMAND_AUDIT_VERBS.includes(verb)) return null;
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const state = COMMAND_AUDIT_STATES.includes(String(raw.state || "")) ? String(raw.state) : "pending";
  return {
    id,
    assistantId: String(raw.assistantId || "").trim() || null,
    thread: String(raw.thread || "").trim() || null,
    runId: String(raw.runId || "").trim() || null,
    turn: String(raw.turn || "").trim() || null,
    verb,
    raw: oneLine(raw.raw),
    parsed: raw.parsed && typeof raw.parsed === "object" ? raw.parsed : null,
    at: String(raw.at || "").trim() || null,
    lineIndex: Math.max(0, Number(raw.lineIndex) || 0),
    occurrence: Math.max(0, Number(raw.occurrence) || 0),
    baseline: raw.baseline && typeof raw.baseline === "object" ? raw.baseline : {},
    state,
    field: raw.field ? String(raw.field) : null,
    showed: raw.showed ? String(raw.showed) : null,
    reason: raw.reason ? String(raw.reason) : null,
    // THE REMEDY A REFUSED SPAWN LINE CARRIES (queue row 1051): the one sentence naming the fix, and - when the line
    // itself was the fault - the line REWRITTEN to what the cut accepts. The next preamble prints both, which is the
    // whole point of keeping them on the entry: an author reads its preamble, not the journal.
    remedy: raw.remedy ? String(raw.remedy) : null,
    remedyLine: raw.remedyLine ? String(raw.remedyLine) : null,
    // THE REPAIR TURN'S OWN STAMP (queue row 1085): the instant this line's refused wake went out. It is the
    // durable half of the dedupe - the id is stable per turn and line, so a re-harvest or a boot that reads the
    // same turn again finds the stamp and does not wake the author twice.
    remedyWokeAt: raw.remedyWokeAt ? String(raw.remedyWokeAt) : null,
    // THE DROPPED-LINE WAKE'S OWN STAMP (queue row 1100): the instant a SPAWN-family line that became NOTHING - an
    // unparsed line, or a start that did not happen - woke its author. Same durability as the stamp above, and the
    // two doors read each other's stamp, so one line refused and then judged again is one wake and not two.
    droppedWokeAt: raw.droppedWokeAt ? String(raw.droppedWokeAt) : null,
    reconciledAt: raw.reconciledAt ? String(raw.reconciledAt) : null,
    // THE RECORD AN APPLIED SPAWN LINE NAMES (queue row 1101). A SPAWN-family entry is applied only when the store
    // holds the thing the line made: `jobId` for a run, `cardId` for an ask-mode card that waits on the reader. A
    // line applied on neither is the defect this field exists to make impossible - three SPAWN IN lines into one
    // tree read applied against a run that had finished an hour earlier, because the reconciliation accepted ANY job
    // with that cwd.
    jobId: raw.jobId ? String(raw.jobId) : null,
    cardId: raw.cardId ? String(raw.cardId) : null,
    // THE CUT READS SO FAR (queue row 1177): how many times the job store has been read back for a SPAWN-family line
    // whose cut has not answered, and when the last read was. Both are persisted so the notice can say how long the
    // panel looked, and so a boot does not start the count again.
    cutReads: Math.max(0, Number(raw.cutReads) || 0),
    cutReadAt: raw.cutReadAt ? String(raw.cutReadAt) : null,
    alertedAt: raw.alertedAt ? String(raw.alertedAt) : null,
    warnedAt: raw.warnedAt ? String(raw.warnedAt) : null,
  };
}

/** Read the audit store. Missing or unreadable answers an empty list, never a throw. */
export function readCommandAudit(file) {
  if (!file || !existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : [];
    return list.map(pickEntry).filter(Boolean).slice(-COMMAND_AUDIT_CAP);
  } catch {
    return [];
  }
}

/** Write the audit store, tmp + rename. */
export function writeCommandAudit(file, entries = []) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const body = JSON.stringify({ version: COMMAND_AUDIT_VERSION, entries: entries.slice(-COMMAND_AUDIT_CAP) }, null, 1);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${body}\n`, "utf8");
    renameSync(tmp, file);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// One store instance for one panel: the file, the in-memory list and the one writer.
export class CommandAuditStore {
  constructor({ file = null, log = () => {}, now = () => Date.now(), cap = COMMAND_AUDIT_CAP } = {}) {
    this.file = file;
    this.log = log;
    this.now = now;
    this.cap = Math.max(50, Number(cap) || COMMAND_AUDIT_CAP);
    this.entries = [];
  }

  load() {
    this.entries = readCommandAudit(this.file).slice(-this.cap);
    return this;
  }

  all() {
    return this.entries.slice();
  }

  byId(id) {
    const wanted = String(id || "");
    return this.entries.find((e) => e.id === wanted) || null;
  }

  forTurn(turn) {
    const wanted = String(turn || "");
    return this.entries.filter((e) => e.turn === wanted);
  }

  forAssistant(assistantId, states = null) {
    const wanted = String(assistantId || "");
    const allow = Array.isArray(states) && states.length ? new Set(states) : null;
    return this.entries.filter((e) => e.assistantId === wanted && (!allow || allow.has(e.state)));
  }

  missingFor(assistantId) {
    return this.forAssistant(assistantId, ["MISSING"]).sort((a, b) => atMs(a.at) - atMs(b.at));
  }

  /** The lines whose read failed: nothing is known about them, so they are listed apart from MISSING. */
  unverifiedFor(assistantId) {
    return this.forAssistant(assistantId, ["unverified"]).sort((a, b) => atMs(a.at) - atMs(b.at));
  }

  pendingOlderThan(ms = 0, now = this.now()) {
    return this.entries.filter((e) => e.state === "pending" && now - atMs(e.at) >= ms);
  }

  /**
   * Everything a reconcile pass should judge again: the pending lines older than the settle window, the unverified
   * ones whose last attempt is older than their own (longer) window, and the `unresolved` SPAWN-family lines whose
   * cut window is still running (queue row 1177). UNVERIFIED IS RETRIED, not re-reported: a reader that failed once
   * may read fine a minute later, and the line it could not judge is not a line the author has to do anything about.
   * UNRESOLVED IS THE CUT'S OWN CLOCK: the job store fills two to several minutes after the turn, so the read is
   * repeated every SPAWN_CUT_REREAD_MS until the window closes and the answer is allowed to become MISSING.
   */
  awaitingReconcile({ pendingOlderThanMs = 0, unverifiedOlderThanMs = 5 * 60_000, unresolvedOlderThanMs = SPAWN_CUT_REREAD_MS, now = this.now() } = {}) {
    return this.entries.filter((e) => {
      if (e.state === "pending") return now - atMs(e.at) >= pendingOlderThanMs;
      if (e.state === "unverified") return now - atMs(e.reconciledAt || e.at) >= unverifiedOlderThanMs;
      if (e.state === "unresolved") return now - atMs(e.cutReadAt || e.reconciledAt || e.at) >= unresolvedOlderThanMs;
      return false;
    });
  }

  // Journal the intent. Returns the existing entry when the same line is read again: that is the whole reason the
  // id is stable, and it is what makes a re-harvest idempotent.
  journal(entry = {}) {
    const id = entry.id || idOf(entry);
    const existing = this.byId(id);
    if (existing) return existing;
    const picked = pickEntry({ ...entry, id, state: entry.state || "pending" });
    if (!picked) return null;
    this.entries.push(picked);
    if (this.entries.length > this.cap) this.entries.splice(0, this.entries.length - this.cap);
    this.save();
    return picked;
  }

  mark(id, patch = {}) {
    const entry = this.byId(id);
    if (!entry) return null;
    let moved = false;
    for (const key of Object.keys(patch)) {
      if (entry[key] !== patch[key]) {
        entry[key] = patch[key];
        moved = true;
      }
    }
    if (moved) this.save();
    return entry;
  }

  // A batch of reconciliations is one write, not one per line: a turn with ten command lines should not rewrite
  // the file ten times while the harvest is still settling.
  updateMany(updates = []) {
    let moved = false;
    for (const { id, patch } of updates) {
      const entry = this.byId(id);
      if (!entry || !patch) continue;
      for (const key of Object.keys(patch)) {
        if (entry[key] !== patch[key]) {
          entry[key] = patch[key];
          moved = true;
        }
      }
    }
    if (moved) this.save();
    return moved;
  }

  save() {
    const out = writeCommandAudit(this.file, this.entries);
    if (!out.ok) this.log(`command audit: could not write ${this.file}: ${out.error}`);
    return out;
  }
}

// ---- the reconciliation, per verb ------------------------------------------------------------------------------
//
// `read` is the bundle of store reads the caller owns. Every one is a read of the store, never a route reply:
//
//   jobs()                     every run summary on the board
//   tasks(assistantId)         one assistant's queue rows
//   journal()                  the panel's journal entries
//   watches(assistantId)       one assistant's watches
//   todos(target)              one tree's TODO list ({ key, items }) or null
//   rules(assistantId)         one assistant's standing rules
//   card(id)                   one clarify card / job
//   restart()                  restart.json ({ queued, consumed })
//   charter(assistantId)       one assistant's charter text
//   alerts()                   the panel's alerts (a spawn card is an answer at ask mode)
//   initiativeNote(parsed, e)  true, false, or { state, field, showed }
//   now()                      the clock, for a test
//
// The answer is the record's next state and, when it is MISSING, the field that disagreed and the sentence the
// store reads instead.
//
// EVERY ANSWER NAMES WHAT IT FOUND (queue row 1101). `jobId` is the run an applied SPAWN-family line created and
// `cardId` the ask-mode card that holds it; a refusal and a MISSING carry neither, so a patch written over an
// older applied entry CLEARS the id it named instead of leaving a stale one behind.
// WHAT AN APPLIED LINE NAMED (queue row 1101, widened by row 1369): the job it created, the card that holds it, or
// the CUT a queue row records for it. The third is what the panel writes at the cut itself, so a line whose job the
// store cannot show is still accounted for by the row that named its tree, branch and thread. `cutTree`/`cutThread`
// are the verdict's own evidence: they are read at judge time and are not persisted on the entry.
const found = (extra = {}) => ({
  jobId: extra.jobId ? String(extra.jobId) : null,
  cardId: extra.cardId ? String(extra.cardId) : null,
  cutTree: extra.cutTree ? String(extra.cutTree) : null,
  cutThread: extra.cutThread ? String(extra.cutThread) : null,
});
const applied = (showed = "", extra = {}) => ({ state: "applied", field: null, showed: showed || null, reason: null, ...found(extra) });
const refused = (reason) => ({
  state: "refused",
  field: null,
  showed: String(reason || "the panel refused this line"),
  reason: String(reason || "the panel refused this line"),
  ...found(),
});
const missing = (field, showed) => ({
  state: "MISSING",
  field: String(field || "store"),
  showed: String(showed || "the store holds no change"),
  reason: null,
  ...found(),
});
// THE READER failed. Nothing was learned about the line, so the answer must not carry a verdict about it: no
// MISSING, no re-issue instruction, and `showed` holds the error text the author (and the PR body) can act on.
const unverified = (error, field = "reconcile") => ({
  state: "unverified",
  field: String(field || "reconcile"),
  showed: `the panel could not read the store back (${String(error || "the reader threw")})`,
  reason: null,
  ...found(),
});

// THE CUT HAS NOT ANSWERED (queue row 1177). This is NOT a verdict about the line: the job store holds nothing for
// it, the window a cut is known to take is still open, and the read will be repeated on the reread clock. It raises
// no card and wakes nobody - the notice's "nothing was started" is for a window that has CLOSED with nothing behind
// it, never for a store that has not filled yet. `cutReads`/`cutReadAt` are the record of how often the panel looked
// and when, so the eventual MISSING can say how long it waited and a boot does not start the count again.
const unresolvedCut = (entry, showed, now) => {
  const reads = (Number(entry.cutReads) || 0) + 1;
  const minutes = Math.round(SPAWN_CUT_WINDOW_MS / 60_000);
  return {
    state: "unresolved",
    field: "job.cwd",
    showed: `the cut is not yet resolved: ${String(showed || "the job store holds nothing for it yet").replace(/\.$/, "")} - the store is read again until the ${minutes}-minute cut window closes (${reads} read${reads === 1 ? "" : "s"} so far)`,
    reason: null,
    cutReads: reads,
    cutReadAt: new Date(Number(now) || Date.now()).toISOString(),
    ...found(),
  };
};

const same = (a, b) => String(a ?? "") === String(b ?? "");
const has = (value) => value !== undefined && value !== null;

// The panel's own word for a refusal, from its journal. `spawn-failed` is deliberately not a refusal kind: the
// line was accepted and the cut failed, which is MISSING, not refused.
function refusalFor(entry, read) {
  const journal = typeof read.journal === "function" ? read.journal() || [] : [];
  if (!journal.length) return null;
  const since = atMs(entry.at) - 5000;
  const kind = {
    spawn: "spawn-refused",
    spawnIn: "spawn-refused",
    queue: "queue-refused",
    note: null,
    watch: "watch-skipped",
    todo: "todo-refused",
    rule: "rule-refused",
    answer: "answer-refused",
    restart: "restart-refused",
    charter: null,
    to: "to-skipped",
    message: "message-refused",
    initiativeNote: "initiative-note-refused",
  }[entry.verb];
  if (!kind) return null;
  const token = oneLine(entry.raw, 80).toLowerCase();
  const target = String(entry.parsed?.target || entry.parsed?.thread || entry.parsed?.card || entry.parsed?.assistant || entry.parsed?.assistantId || "").toLowerCase();
  // A REFUSAL IS NEVER BORROWED FROM ANOTHER ROW (queue row 1369). The target clause below matches the project name,
  // and every refusal for that project carries it: measured 2026-12-21, #1368's kind-mismatch sentence was written as
  // the reason for #1367's and #1369's lines, which were never refused at all. A sentence that names a row answers
  // that row, so a SPAWN-family line only accepts a refusal whose own text names no row or names the one it answered.
  const namedRow = Number(entry.parsed?.taskId) > 0 ? Number(entry.parsed.taskId) : Number(entry.parsed?.rowId) > 0 ? Number(entry.parsed.rowId) : rowIdNamed(entry.raw);
  const ours = (line) => (entry.verb === "spawn" || entry.verb === "spawnIn" ? refusalAnswersRow(String(line?.text || ""), namedRow) : true);
  const nearby = [...journal]
    .reverse()
    .filter((line) => line && line.kind === kind && (!atMs(line.at) || atMs(line.at) >= since))
    .filter(ours);
  const hit =
    nearby.find((line) => {
      const text = String(line.text || "").toLowerCase();
      return (token && text.includes(token.slice(0, 40))) || (target && text.includes(target));
    }) ||
    // A route's refusal often names the target in words the line did not (an assistant's display name, a row's
    // title). When the turn wrote exactly one refusal of this kind in the window, that refusal IS this line's:
    // attributing it is safe, and leaving it MISSING would call a receipted refusal a lost action.
    (nearby.length === 1 ? nearby[0] : null);
  return hit ? String(hit.text || kind) : null;
}

function jobTurn(job) {
  return String(job?.origin?.turnId || "");
}

function jobAfter(job, entry) {
  const when = atMs(job?.startedAt || job?.createdAt || job?.at || "");
  return !when || when >= atMs(entry.at) - 2000;
}

function spawnCardFor(entry, read) {
  const alerts = typeof read.alerts === "function" ? read.alerts() || [] : [];
  const target = normPath(entry.parsed?.target);
  // THE CARD A LINE BECAME (queue row 1101, corrected for row 1100). `addSpawnAlert` keeps the proposing turn on the
  // ALERT (`a.turnId`) and rewrites a bare project name in `spawn.target` to that project's checkout path, so a read
  // that only looked at `a.spawn.turnId` and the rewritten target could never find the card - an ask-mode line then
  // judged MISSING with the card sitting open on the board. Both spellings of the turn are read, and the target is
  // matched against the card's tree OR the project name the line actually wrote.
  const matches = (a) => {
    if (!a || !a.spawn || a.status === "done") return false;
    if (String(a.turnId || a.spawn.turnId || "") !== String(entry.turn || "")) return false;
    if (!target) return true;
    return normPath(a.spawn.target) === target || normPath(a.spawn.project) === target;
  };
  return alerts.find(matches) || null;
}

function reconcileSpawn(entry, read) {
  const p = entry.parsed || {};
  const jobs = typeof read.jobs === "function" ? read.jobs() || [] : [];
  const now = (() => {
    const t = typeof read.now === "function" ? Number(read.now()) : NaN;
    return Number.isFinite(t) ? t : Date.now();
  })();
  // THE FOUR PLACES A CUT'S JOB CAN BE FOUND (queue row 1177): the turn, the row, the tree or the phrase, and a
  // prompt that carries the row. The old read accepted only the turn and the tree, so a job whose tree was not
  // registered yet read as no job at all - and the line was called dropped while its worker was already cutting.
  // `baseline.jobIds` is what existed BEFORE the turn: a job that predates the line is never its evidence.
  const rowId = Number(p.taskId) > 0 ? Number(p.taskId) : Number(p.rowId) > 0 ? Number(p.rowId) : null;
  // WHAT THE ROW RECORDS IS WHAT THE CUT DID (queue row 1369), and it is read BEFORE the job store is asked, because
  // the record names the places the job can be found: the tree the panel ASSIGNED this row and the threads it has
  // carried. Measured 2026-12-21: rows 1364 and 1358 each carried their cut - 64 and 38 seconds after their lines -
  // while the store the notice read held no job for either, and the notice told the author to write both lines again.
  //
  // The row is read only when the line NAMED one: a line with no row owes no row an answer, and a row that records a
  // cut from before the line is another line's cut (lib/spawn-check.js `rowCutOfLine`).
  const rowRec = Number(rowId) > 0 && typeof read.row === "function" ? read.row(entry.assistantId, rowId) : null;
  const rowThreads = (() => {
    if (!rowRec) return [];
    const out = [rowRec.thread, ...(Array.isArray(rowRec.threads) ? rowRec.threads : [])]
      .map((t) => String(t || "").trim())
      .filter(Boolean);
    return [...new Set(out)];
  })();
  const job = cutRunOfSpawn({
    jobs,
    turn: entry.turn,
    tree: entry.verb === "spawnIn" ? p.target : "",
    phrase: entry.verb === "spawnIn" ? "" : p.phrase,
    rowId,
    rowTree: String(rowRec?.worktree || "").trim(),
    rowThreads,
    since: atMs(entry.at),
    exclude: Array.isArray(entry.baseline?.jobIds) ? entry.baseline.jobIds : null,
  });
  if (job) {
    // A RUN THAT WAS REFUSED IS NOT A LINE THAT RAN (queue row 1295). The cut worked and the job exists, so the old
    // read answered "job <id> runs in <tree>" for a run the provider had already refused - and when the job did not
    // link to the line it answered "no job exists for the <project> this line cut" instead. Both hid the one fact an
    // author can act on: what refused the run, and its own words.
    const refusal = refusalSentenceOf(job);
    if (refusal) return refused(refusal);
    return applied(`job ${job.id} runs in ${job.cwd || job.tree?.path || "(its tree)"}`, { jobId: job.id });
  }
  // THE LINE'S RUN MAY BE REFUSED WITHOUT BEING LINKED TO IT (queue row 1295): a run started by the row's own sweep,
  // or one that existed before this turn wrote the line, is filtered out of `cutRunOfSpawn` by its clock and by the
  // baseline - which is how a 402 came to be read as a cut that found nothing. A refusal is evidence the work did
  // not start, whatever the job's clock says, so it is looked up before the missing sentence can be written.
  const refusedForLine = () =>
    refusedRunOfSpawn({
      jobs,
      turn: entry.turn,
      tree: entry.verb === "spawnIn" ? p.target : "",
      phrase: entry.verb === "spawnIn" ? "" : p.phrase,
      rowId,
      // A REFUSAL FROM ANOTHER SHIFT IS NOT THIS LINE'S (queue row 1369): a run that ended hours before the line was
      // written is history, and its sentence printed as this line's `why` is an old refusal replayed as tonight's.
      since: atMs(entry.at),
    });
  const card = spawnCardFor(entry, read);
  if (card) return applied(`card ${card.id} waits for the reader to start ${p.target || "this line"}`, { cardId: card.id });
  // A REFUSED RUN IS A SETTLED FACT, so it does not wait out the cut's window (queue row 1295): the window exists for
  // a cut that has not answered yet, and a job whose provider already refused it has answered. A SPAWN IN is left to
  // the hold check below, because a LIVE run in that tree is the more specific obstacle for that form.
  if (entry.verb !== "spawnIn") {
    const prior = refusedForLine();
    if (prior) return refused(refusalSentenceOf(prior));
  }
  // WHAT THE ROW RECORDS (queue row 1369): the cut the panel wrote at the cut, read above and carried into the job
  // matcher - it now asks the row's tree and threads too, so a store copy that lost the job still answers.
  const rowCut = rowCutOfLine({ row: rowRec, rowId, at: atMs(entry.at) });
  if (rowCut) {
    const where = rowCut.tree || rowCut.branch || "(its tree)";
    return applied(`row #${rowId} records the cut into ${where}${rowCut.at ? ` at ${rowCut.at}` : ""}${rowCut.thread ? ` on ${rowCut.thread}` : ""}`, {
      cutTree: where,
      cutThread: rowCut.thread,
    });
  }
  const rowClosed = rowIsClosed(rowRec);
  // A CLOSED ROW OWES NOTHING (queue row 1369): the sentence says so, and the wake door stands down on the same fact
  // (lib/assistant/apply.js `wakeSpawnNotApplied`). No notice may ask an author to write a line for a row that is done.
  const closedOwed = rowClosed ? `, and row #${rowId} reads done - nothing is owed to it` : "";
  // THE CUT HAS NOT ANSWERED YET IS NOT THE CUT DID NOTHING (queue row 1177). While the window a cut is known to take
  // is open, and the panel has no settled verdict of its own (its spawn debt is still owed), the answer is
  // `unresolved`: retried on the reread clock, silent to the author, no card. A debt the panel ALREADY settled
  // `failed`, `skipped`, `landed` or `parked` is a cut that answered with no run, so it is judged at once. A ROW THAT
  // READS DONE IS A SETTLED FACT TOO (queue row 1369): nothing is owed to a closed row, so its line is judged now
  // rather than held open for a cut nobody needs.
  const debt = typeof read.spawnDebt === "function" ? read.spawnDebt(entry) : null;
  const known = ["failed", "skipped", "landed", "parked"].includes(String(debt?.outcome || "").trim().toLowerCase());
  const looked = entry.verb === "spawnIn"
    ? `the job store holds no run in ${p.target || "(no tree named)"} yet`
    : `the job store holds no run for ${p.phrase ? `the tree AS ${p.phrase}` : `the ${p.target || "named project"}`} yet`;
  if (!known && !rowClosed && spawnCutWindowOpen(entry.at, now)) return unresolvedCut(entry, looked, now);
  // THE WINDOW IS CLOSED (or the panel already knows the cut failed): MISSING is now the true word, and it carries
  // the number of reads that got here, so the notice can prove the store was read rather than merely asked once.
  const withReads = (answer) => ({
    ...answer,
    cutReads: Number(entry.cutReads) || 0,
    cutReadAt: entry.cutReadAt || null,
  });
  if (entry.verb === "spawnIn") {
    // NOTHING RAN, AND THE TREE ALREADY CARRIED A RUN: the one sentence a reader can act on names the thread and the
    // run on it (lib/spawn-in-hold.js, the same sentence the harvest writes to its journal).
    //
    // A LIVE RUN IS THE REFUSAL (queue row 1203). A tree whose last run ENDED did not refuse this line: the re-issue
    // rule accepts that tree, and the cut starts a run in it. Calling such a line `refused` put the obstacle in the
    // wrong place and told the author a tree was closed that is open, which is how six re-issues ended up cutting
    // fresh trees over work they were meant to continue. That answer is MISSING instead - the store's own word for
    // "the panel read the line and ran clean, and the store does not hold the change" - and the sentence rides as
    // `showed`, so the author reads the run, the tree, and the remedy that works.
    const hold = spawnInHold(p.target, jobs, { exceptTurn: entry.turn });
    if (hold?.refused) return refused(hold.sentence);
    if (hold) return withReads(missing("job.cwd", hold.sentence));
    const prior = refusedForLine();
    if (prior) return refused(refusalSentenceOf(prior));
    return withReads(missing("job.cwd", `no job exists with cwd ${p.target || "(no tree named)"}${closedOwed}`));
  }
  const prior = refusedForLine();
  if (prior) return refused(refusalSentenceOf(prior));
  return withReads(
    missing(
      "job.cwd",
      `no job exists for ${p.phrase ? `the tree AS ${p.phrase}` : `the ${p.target || "named project"}`} this line cut${Number(entry.cutReads) > 0 ? ` (the store was read ${Number(entry.cutReads)} time${Number(entry.cutReads) === 1 ? "" : "s"} over the ${Math.round(SPAWN_CUT_WINDOW_MS / 60_000)}-minute cut window, and it holds nothing)` : ""}${closedOwed}`,
    ),
  );
}

function reconcileQueue(entry, read) {
  const p = entry.parsed || {};
  const who = String(p.assistantId || entry.assistantId || "");
  const tasks = typeof read.tasks === "function" ? read.tasks(who) || [] : [];
  const action = String(p.action || "add");
  const fields = ["title", "detail", "state", "thread", "worktree", "branch", "reason"];
  if (action === "add") {
    const key = String(p.carriedKey || `${entry.turn}|queue|${entry.occurrence}`);
    const wantedTitle = String(p.title ?? p.text ?? "");
    const row =
      tasks.find((t) => String(t.carriedKey || "") === key) ||
      tasks.find((t) => same(t.title, wantedTitle) && (!atMs(t.createdAt) || atMs(t.createdAt) >= atMs(entry.at) - 2000));
    if (!row) return missing("row", `no row in ${who || entry.assistantId}'s queue carries ${JSON.stringify(oneLine(wantedTitle, 80))}`);
    for (const field of fields) {
      if (!has(p[field])) continue;
      if (!same(row[field], p[field])) {
        return missing(field, `${field} reads ${JSON.stringify(row[field] ?? null)} (asked ${JSON.stringify(p[field])})`);
      }
    }
    return applied(`row #${row.id} in ${who || entry.assistantId}'s queue reads ${JSON.stringify(oneLine(row.title, 60))}`);
  }
  const id = Number(p.id ?? p.payload?.id ?? 0);
  const row = tasks.find((t) => Number(t.id) === id);
  if (!row) return missing("id", `no row #${id || "(none)"} in ${who || entry.assistantId}'s queue`);
  const asked = p.fields || p.payload || {};
  for (const field of fields) {
    if (!has(asked[field])) continue;
    if (!same(row[field], asked[field])) {
      return missing(field, `${field} on row #${row.id} reads ${JSON.stringify(row[field] ?? null)} (asked ${JSON.stringify(asked[field])})`);
    }
  }
  return applied(`row #${row.id} reads ${String(entry.parsed?.action || "the asked fields")}`);
}

function reconcileNote(entry, read) {
  const p = entry.parsed || {};
  const journal = typeof read.journal === "function" ? read.journal() || [] : [];
  const hit = [...journal].reverse().find((j) => j && j.kind === "note" && same(j.text, p.text));
  if (!hit) return missing("journal.id", "the journal holds no note with that text");
  const floor = Number(entry.baseline?.journalSeq) || 0;
  if (floor && Number(hit.id) && Number(hit.id) <= floor) {
    return missing("journal.id", `the only note with that text is journal entry ${hit.id}, which existed before this turn`);
  }
  return applied(`journal entry ${hit.id}`);
}

function reconcileWatch(entry, read) {
  const p = entry.parsed || {};
  const watches = typeof read.watches === "function" ? read.watches(entry.assistantId) || [] : [];
  const hit = watches.find((w) => same(w.thread, p.thread));
  if (!hit) return missing("watch.thread", `no watch exists on ${p.thread}`);
  const ids = Array.isArray(entry.baseline?.watchIds) ? entry.baseline.watchIds : [];
  if (ids.includes(String(hit.id))) return missing("watch.id", `the watch on ${p.thread} is ${hit.id}, which existed before this turn`);
  return applied(`watch ${hit.id} on ${p.thread}`);
}

function reconcileTodo(entry, read) {
  const p = entry.parsed || {};
  // THE FREE `spawn` THAT BROKE THE CHECKER (queue row 1085). This read `Number.isFinite(spawn)` on an identifier
  // that is not in scope - `spawn` is the GRAMMAR's kind name, never a variable here - so every TODO line with no
  // explicit target threw ReferenceError and was then recorded as MISSING. `spawned` is the value the block above
  // already computed; the two names are one letter-family apart, which is why 178 entries carried the error and
  // nobody saw a stack.
  const spawned = Number(p.spawn);
  const spawnNamed = Number.isFinite(spawned) && spawned >= 0;
  let target = String(p.target || "").trim();
  if (!target && spawnNamed) {
    const jobs = typeof read.jobs === "function" ? read.jobs() || [] : [];
    const spawnEntries = typeof read.spawnTrees === "function" ? read.spawnTrees(entry.turn) || [] : [];
    target = String(spawnEntries[spawned] || jobs.find((j) => jobTurn(j) === String(entry.turn || ""))?.cwd || "");
  }
  const list = target && typeof read.todos === "function" ? read.todos(target) : null;
  if (!list) {
    // A REFUSAL NAMES THE TREE IT TRIED, and never a tree that is not in the turn. `target` is the directory the
    // LINE named, or the SPAWN's tree when it named none; only when neither exists does the sentence stop naming a
    // tree at all - the old fallback said "the tree the SPAWN above names" on a turn carrying no SPAWN, which
    // pointed the writer at a tree that was never there.
    if (target) return missing("tree", `no TODO list exists for ${target}`);
    if (spawnNamed) return missing("tree", `no TODO list exists for the tree the SPAWN above names - the store holds no directory for that SPAWN`);
    return missing("tree", "this TODO line names no worktree and no SPAWN above it names one either - nothing was written");
  }
  const items = Array.isArray(list.items) ? list.items : [];
  const op = String(p.op || "add");
  if (op === "add") {
    const hit = [...items].reverse().find((item) => same(item.text, p.text));
    if (!hit) return missing("item.text", `the list for ${target} holds no item reading ${JSON.stringify(oneLine(p.text, 80))}`);
    const ids = Array.isArray(entry.baseline?.todoIds) ? entry.baseline.todoIds : [];
    if (ids.includes(String(hit.id)) && (!atMs(hit.at) || atMs(hit.at) < atMs(entry.at))) {
      return missing("item.id", `the only item with that text is #${hit.id}, which existed before this turn`);
    }
    return applied(`item #${hit.id} in ${target}`);
  }
  const id = Number(p.id);
  const hit = items.find((item) => Number(item.id) === id);
  if (op === "drop") {
    // A DROP MARKS THE ITEM; IT DOES NOT REMOVE IT (row 1111). This branch read "gone from the list" as the success
    // shape, but the store sets status `dropped` and keeps the item - that is how the row draws it, with its own
    // glyph - so EVERY real drop audited MISSING: "item #55 is still on the list for ...", the sentence that tells
    // the author the write was lost and to re-issue it. A line that resolved, landed and was reported lost is the
    // same defect as one that never resolved, seen from the read side.
    if (!hit) return missing("item.id", `item #${id} is not on the list for ${target}`);
    const actual = String(hit.status || "open");
    if (actual !== "dropped") return missing("item.status", `item #${id} reads ${JSON.stringify(actual)} (asked "dropped")`);
    return applied(`item #${id} reads dropped in ${target}`);
  }
  if (!hit) return missing("item.id", `item #${id} is not on the list for ${target}`);
  const wanted = op === "done" ? "done" : op === "doing" ? "doing" : "open";
  const actual = String(hit.status || "open");
  if (wanted === "open" ? actual === "done" : actual !== wanted) {
    return missing("item.status", `item #${id} reads ${JSON.stringify(actual)} (asked ${JSON.stringify(wanted)})`);
  }
  return applied(`item #${id} reads ${actual}`);
}

function reconcileRule(entry, read) {
  const p = entry.parsed || {};
  const rules = typeof read.rules === "function" ? read.rules(entry.assistantId) || [] : [];
  const hit = [...rules].reverse().find((r) => same(r.text, p.text));
  if (!hit) return missing("rule.id", "no rule with that text is in this assistant's list");
  const ids = Array.isArray(entry.baseline?.ruleIds) ? entry.baseline.ruleIds : [];
  if (ids.includes(String(hit.id))) return missing("rule.id", `the only rule with that text is ${hit.id}, which existed before this turn`);
  return applied(`rule ${hit.id}`);
}

function reconcileCharter(entry, read) {
  const p = entry.parsed || {};
  const text = typeof read.charter === "function" ? String(read.charter(entry.assistantId) || "") : "";
  const sha = createHash("sha256").update(text).digest("hex");
  const before = String(entry.baseline?.charterSha || "");
  if (before && sha !== before) return applied(`the charter sha is now ${sha.slice(0, 12)}, not ${before.slice(0, 12)}`);
  if (p.text && text.includes(String(p.text))) return applied("the charter holds the entry");
  return missing("charter.sha", `the charter sha still reads ${sha.slice(0, 12)} and the entry is not in the text`);
}

function reconcileAnswer(entry, read) {
  const p = entry.parsed || {};
  const card = typeof read.card === "function" ? read.card(String(p.card || "")) : null;
  const state = card?.question?.ownerAsk?.state || null;
  if (!card || !card.question || state !== "asked") {
    return applied(`card ${p.card || "(none)"} no longer reads pending (${state || "no open question"})`);
  }
  return missing("ownerAsk.state", `card ${p.card} still reads ownerAsk.state ${JSON.stringify(state)}`);
}

function reconcileRestart(entry, read) {
  const p = entry.parsed || {};
  const record = typeof read.restart === "function" ? read.restart() || {} : {};
  const rows = [...(Array.isArray(record.queued) ? record.queued : []), ...(Array.isArray(record.consumed) ? record.consumed : [])];
  const hit = rows.find((row) => {
    if (!row) return false;
    if (p.reason && same(row.reason, p.reason)) return true;
    if (row.id && same(row.id, p.id)) return true;
    return false;
  });
  if (!hit) return missing("restart.id", `restart.json holds no ${p.target || "restart"} entry with reason ${JSON.stringify(oneLine(p.reason, 80))}`);
  const ids = Array.isArray(entry.baseline?.restartIds) ? entry.baseline.restartIds : [];
  if (ids.includes(String(hit.id))) return missing("restart.id", `the only matching restart record is ${hit.id}, which existed before this turn`);
  return applied(`restart record ${hit.id}`);
}

function reconcileTo(entry, read) {
  const p = entry.parsed || {};
  const jobs = typeof read.jobs === "function" ? read.jobs() || [] : [];
  const hit = jobs.find((j) => same(j.thread, p.thread) && (jobTurn(j) === String(entry.turn || "") || jobAfter(j, entry)));
  if (hit) return applied(`job ${hit.id || "(no id)"} on ${p.thread}`);
  const alerts = typeof read.alerts === "function" ? read.alerts() || [] : [];
  const draft = alerts.find((a) => a && a.draft && same(a.draft.thread, p.thread) && same(a.turnId, entry.turn));
  if (draft) return applied(`draft card ${draft.id} waits for the reader`);
  return missing("job.thread", `no job or draft exists on ${p.thread} from this turn`);
}

function reconcileMessage(entry, read) {
  const p = entry.parsed || {};
  const jobs = typeof read.jobs === "function" ? read.jobs() || [] : [];
  const hit = jobs.find((j) => same(j.thread, p.thread) && (jobTurn(j) === String(entry.turn || "") || jobAfter(j, entry)));
  if (hit) return applied(`job ${hit.id || "(no id)"} on ${p.thread}`);
  return missing("job.thread", `no job exists on ${p.thread} from this turn`);
}

function reconcileInitiativeNote(entry, read) {
  if (typeof read.initiativeNote !== "function") return refused("this panel has no initiative store, so the note was not logged");
  const out = read.initiativeNote(entry.parsed || {}, entry);
  if (out === true) return applied("the initiative's log holds the note");
  if (out && typeof out === "object") return out;
  return missing("initiative.note", "the initiative's log holds no note with that text from this assistant");
}

/**
 * Reconcile one journalled line against the stores it was meant to change.
 * @param {object} entry the store's record
 * @param {object} read the store reads above
 * @returns {{state: string, field: string|null, showed: string|null, reason: string|null}}
 */
export function reconcileEntry(entry, read = {}) {
  if (!entry) return missing("entry", "the audit record is missing");
  // A line the grammar could not read was never going to be carried out. It is recorded as refused at journal
  // time and never re-litigated here: calling it MISSING would warn about an action nobody asked for.
  if (!entry.parsed) return refused(entry.reason || "the grammar did not read this line");
  const refusedByPanel = refusalFor(entry, read);
  if (refusedByPanel) return refused(refusedByPanel);
  switch (entry.verb) {
    case "spawn":
    case "spawnIn": {
      const out = reconcileSpawn(entry, read);
      // AN APPLIED SPAWN LINE NAMES WHAT IT MADE (queue row 1101). The word applied is the panel saying the line was
      // carried out; with no job and no card behind it that sentence is false, and it was false three times on
      // 2026-12-14. A reconciliation that answers applied without either is turned into MISSING here, so no reader
      // downstream - a card, a preamble, a digest - can print the word for a line nothing exists behind.
      if (out.state === "applied" && !out.jobId && !out.cardId && !out.cutTree) {
        return missing("job.id", `nothing exists behind ${entry.verb === "spawnIn" ? "this SPAWN IN" : "this SPAWN"}: no job and no card was named, so the line is not carried out`);
      }
      return out;
    }
    case "queue":
      return reconcileQueue(entry, read);
    case "note":
      return reconcileNote(entry, read);
    case "watch":
      return reconcileWatch(entry, read);
    case "todo":
      return reconcileTodo(entry, read);
    case "rule":
      return reconcileRule(entry, read);
    case "charter":
      return reconcileCharter(entry, read);
    case "answer":
      return reconcileAnswer(entry, read);
    case "restart":
      return reconcileRestart(entry, read);
    case "to":
      return reconcileTo(entry, read);
    case "message":
      return reconcileMessage(entry, read);
    case "initiativeNote":
      return reconcileInitiativeNote(entry, read);
    default:
      return missing("verb", `no reconciliation is implemented for ${JSON.stringify(entry.verb)}`);
  }
}

/**
 * Reconcile one journalled line, and NEVER let the reader's own failure become a verdict about the line.
 *
 * This is the door the harvest and the sentry both call. `reconcileEntry` may throw on a bug in a reader (the
 * ReferenceError this row exists for) or on a store that throws instead of answering; the answer here is
 * `unverified` with the error text, which raises no card, prints no re-issue and leaves the entry re-tryable.
 * @returns {{state: string, field: string|null, showed: string|null, reason: string|null}}
 */
export function reconcileGuarded(entry, read = {}) {
  try {
    return reconcileEntry(entry, read);
  } catch (err) {
    const name = err && err.name ? String(err.name) : "Error";
    const message = err && err.message ? String(err.message) : String(err || "the reader threw");
    return unverified(`${name}: ${message}`);
  }
}

// The line as the warning quotes it: the verb once, then the rest of the line. A raw `QUEUE assistant-1 | ...`
// becomes `QUEUE assistant-1 | ...`, never `QUEUE QUEUE assistant-1 | ...`.
export function commandAuditLineText(entry, cap = 160) {
  const raw = oneLine(entry?.raw, cap);
  const label = {
    spawn: "SPAWN",
    spawnIn: "SPAWN IN",
    initiativeNote: "INITIATIVE NOTE",
    to: "TO",
    watch: "WATCH",
    note: "NOTE",
    rule: "RULE",
    charter: "CHARTER",
    restart: "RESTART",
    todo: "TODO",
    queue: "QUEUE",
    message: "MESSAGE",
    answer: "ANSWER",
  }[String(entry?.verb || "")] || String(entry?.verb || "COMMAND").toUpperCase();
  const pattern = new RegExp(`^\\s*${label.split(/\s+/).join("\\s+")}\\b`, "i");
  const rest = raw.replace(pattern, "").trimStart();
  if (!rest) return raw;
  return `${label}${/^[:;,-]/.test(rest) ? "" : " "}${rest}`;
}

// ONE FORMATTER, THREE SENTENCES THAT MUST NEVER READ ALIKE (queue row 1085). Each state is the panel saying
// something different about the line, and a reader that confuses two of them acts on the wrong one:
//
//   MISSING     the reader ran clean and the store does not hold the change  -> re-issue it or correct it
//   refused     the panel SAID NO, with its reason                            -> write the line the remedy names
//   unverified  the panel could not READ the store back                       -> nothing to re-issue; it is re-tried
//
// Only MISSING and refused may ask the author to write anything, and only a refusal carries a remedy sentence:
// telling an author to re-issue a line whose write landed is how four TODO rows were duplicated on 2026-12-10.
export function warningLine(entry) {
  const line = commandAuditLineText(entry, 160);
  const state = String(entry?.state || "");
  if (state === "unverified") return unverifiedLine(entry);
  if (state === "unresolved") return unresolvedLine(entry);
  if (state === "refused") return refusedLine(entry);
  const instead = oneLine(entry?.showed || entry?.reason || "the store holds no change", 200);
  return `your turn wrote ${line} and ${instead} - re-issue it or correct it`;
}

// A REFUSAL: the panel said no, and the remedy is the next thing to write. Never the word "lost", never "re-issue":
// the author's line reached the panel and was declined, which is a different act from a line that vanished.
export function refusedLine(entry) {
  const line = commandAuditLineText(entry, 160);
  const said = oneLine(entry?.showed || entry?.reason || "the panel refused it", 200);
  const fix = String(entry?.remedyLine || "").trim()
    ? `write instead: ${oneLine(entry.remedyLine, 300)}`
    : String(entry?.remedy || "").trim()
      ? `the fix: ${oneLine(entry.remedy, 220)}`
      : "";
  return `your turn wrote ${line} and the panel refused it: ${said}${fix ? ` - ${fix}` : " - nothing was carried out"}`;
}

// AN UNVERIFIED LINE: the reader failed, so the panel knows nothing about the line. It is not lost, it is not
// missing and nothing has to be re-issued; it is read again on the next reconcile. The error is quoted, because the
// one reader who can fix the checker needs the error text.
export function unverifiedLine(entry) {
  const line = commandAuditLineText(entry, 160);
  const why = oneLine(entry?.showed || "the panel could not read the store back", 200);
  return `your turn wrote ${line} and it is UNVERIFIED, not lost: ${why} - nothing is owed and nothing is re-issued; the line is read again on the next reconcile`;
}

// A LINE WHOSE CUT HAS NOT ANSWERED (queue row 1177). The fourth voice, and it must never read like the first
// three: the store has not been read back into an answer yet, so the line is NOT "not carried out". The sentence
// says "not yet resolved", names how many reads the window has had, and asks for nothing - re-issuing here is what
// put a second worker on the same row on 2026-12-17.
export function unresolvedLine(entry) {
  const line = commandAuditLineText(entry, 160);
  const why = oneLine(entry?.showed || "the job store holds nothing for it yet", 200);
  const reads = Number(entry?.cutReads) || 0;
  return `your turn wrote ${line} and it is NOT YET RESOLVED: ${why} - nothing is re-issued while the cut window is open; the store is read again (${reads} read${reads === 1 ? "" : "s"} so far), and the line is called dropped only if that window closes with nothing behind it`;
}
