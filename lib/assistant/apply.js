// The assistant's answer, carried out: the carried-line ledger that stops a re-read of a stored turn from sending a
// line twice, the per-turn command audit that reconciles what a turn WROTE against what the panel DID, `harvest` and
// `applyActions` (every NOTE, INITIATIVE NOTE, WATCH, RULE, CHARTER, RESTART, TODO, SPAWN, QUEUE, MESSAGE and TO),
// `carry`, and the sentry pass that replays a line nothing accounted for.
//
// The fourth and last of the module-separation card's four cuts for lib/assistant.js
// (docs/reports/module-separation-plan-2026-11-28.html, entry 4, measured at 3bb43694). The card's range is 6,655-7,473,
// 819 lines, "the carried-line ledger, the per-turn audit and applyActions". Re-measured on 70e76e9b, this base,
// after cuts 1-3 have left the file: lib/assistant.js is 394,254 bytes and 6,697 lines, and the section runs from its
// own banner at 4,179 to replayAudit's closing brace at 5,196, which is 1,018 lines. The card's 819 is the ledger
// through applyActions' brace; the per-turn audit's own methods open at their banner on 4,997, directly under that
// brace, and the card's own row names the per-turn audit as part of this cut, so they move with it. The extra 199
// lines are that audit block, not a wider cut: every line of the card's span is present and no line outside the
// section moved.
//
// WHAT MOVED, byte for byte: carryKeyFor, carriedLine, noteCarriedLine, harvest, applyActions, carry, auditMode,
// findAudit, openAudit, settleAudit, reportCommandGap, checkCommandAudit and replayAudit.
//
// HOW THE MOVE STAYS PURE: these are methods on Assistant and every one of them reads `this`. Written as free
// functions they would have to be rewritten, so the section is a class here and it sits BETWEEN the parent's
// `Assistant` and ./assistant/queue-ops.js: Assistant -> AssistantApply -> AssistantQueueOps -> AssistantBriefing.
// Both earlier cut classes are untouched, the instance is the same object, every method resolves exactly as it did,
// and not one moved line is edited. The parent keeps the only name its importers read (`Assistant`) and gains the
// import of this class and its `extends` clause; nothing else about it changes.
//
// The imports below are the module-level names the sections read, each taken from the same module it was imported
// from in lib/assistant.js. The one name the parent defines itself is ASSISTANT_THREAD, a one-line alias of
// PRIMARY_THREAD; the alias is repeated here rather than imported back from the parent, which would make the module
// graph a cycle. PRIMARY_THREAD still has one definition, in ../assistants.js. Nothing here imports lib/assistant.js,
// so either file can be imported first.

import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PRIMARY_ASSISTANT, PRIMARY_THREAD, RULE_MAX } from "../assistants.js";
import { isNoPreference } from "../clarify-answer.js";
import { ASSISTANT_DIRECTOR_ID } from "../roles.js";
import { parseActions, spawnSpecFromAction, SPAWN_PROMPT_CAP } from "./actions.js";
import { steerLiveRun, STEER_DELIVERED } from "./steer.js";
import { spawnRemedyFor } from "./spawn-remedy.js";
import { spawnInHold } from "../spawn-in-hold.js";
import { readSpawnLine } from "../spawn-line.js";
import { rowIdNamed } from "../spawn-dropped.js";
import { turnoverRowKey } from "../project-turnover.js";
import { COMMAND_AUDIT_RETRYABLE, reconcileGuarded, unverifiedLine, warningLine } from "./command-audit.js";
// THE CUT'S OWN WINDOW (queue row 1177): the audit holds a SPAWN-family line `unresolved` over it, and the interim
// journal line names the same number. One constant, read from the module that owns the cut's checks.
import { SPAWN_CUT_WINDOW_MS, rowIsClosed } from "../spawn-check.js";
import { kindFromAnswer, kindMissingRefusal, kindUnknownRefusal } from "../branch-kind.js";
import {
  COMMAND_AUDIT_CAP,
  COMMAND_AUDIT_WINDOW_MS,
  claimLine,
  gaps as auditGaps,
  newAudit,
  scanCommands,
  settleLine,
} from "./audit.js";
import { ALERT_CAP, COMMAND_AUDIT_MODES, NOTE_TEXT_CAP } from "./config.js";
import { applyRule, ruleJournalText, ruleListLabel, ruleOutcomeText } from "./rules.js";
import { AssistantQueueOps } from "./queue-ops.js";
import { readQueueFile, TASK_DETAIL_MAX, TASK_TITLE_MAX } from "./queue.js";
import { clip, endedAtMs, isLive, minutes, nowIso, reasonOf, turnProse } from "./read.js";
import { sentenceOf } from "../spawn-check.js";
import { CARRIED_CAP } from "./store-file.js";

// Assistant #1's thread, the same one-line alias lib/assistant.js exports: see the header above for why it is
// repeated here instead of imported back. PRIMARY_THREAD is the one definition.
const ASSISTANT_THREAD = PRIMARY_THREAD;

// The class AssistantApply sits between Assistant and AssistantQueueOps, so the queue and briefing methods still
// resolve on the instance and every method below keeps the same `this`.
export class AssistantApply extends AssistantQueueOps {
  // ---- the carried-line ledger -------------------------------------------------------------------------
  // A QUEUE or MESSAGE line is keyed by the turn that wrote it and its place among that turn's lines of the same
  // kind. `parseActions` keeps no line index, and the occurrence order IS the index: a re-read of the same stored
  // turn parses the same text in the same order, so it computes the same keys. Nothing here depends on what this
  // process remembers — the QUEUE side writes its key into the row it filed, and the MESSAGE side's record is
  // persisted in assistant.json — because the thing that failed was exactly an in-memory window (`harvested`,
  // capped at 50, evicted in harvest order). Measured on the 19:05 boot: five texts, eighteen extra rows, two
  // extra real turns, every one of them a line whose turn had left that window.
  carryKeyFor(job, kind, index) {
    const turn = String(job?.id || "").trim();
    if (!turn) return null;
    return `${turn}|${String(kind || "").trim()}|${Math.max(0, Number(index) || 0)}`;
  }

  carriedLine(key) {
    if (!key) return null;
    return this.carriedLines.find((x) => x && x.key === key) || null;
  }

  // `outcome` is settled on the SAME record: null means "recorded before the line ran" (a MESSAGE that was written
  // down before it was sent, so a crash in between leaves it carried rather than re-sendable), `filed`/`sent` mean
  // the work exists, and `refused` is a line whose carrying was decided against. Every one of them blocks a second
  // carry: a re-read is not a retry, and the author's next turn writes a new line if the work still needs doing.
  noteCarriedLine(key, { kind, who = null, job = null, target = null, outcome = null, ref = null } = {}) {
    if (!key) return null;
    let item = this.carriedLine(key);
    if (!item) {
      item = {
        key,
        kind: String(kind || "").trim() || "queue",
        who: who ? String(who) : null,
        turnId: job?.id ? String(job.id) : null,
        target: target ? String(target) : null,
        at: nowIso(),
        outcome: null,
        ref: null,
      };
      this.carriedLines.push(item);
      if (this.carriedLines.length > CARRIED_CAP) this.carriedLines.splice(0, this.carriedLines.length - CARRIED_CAP);
    }
    if (outcome) item.outcome = String(outcome);
    if (ref !== null && ref !== undefined) item.ref = ref;
    // On disk at once, not on the 400 ms debounce: the record's whole job is to answer a process that starts after
    // this one, and a MESSAGE sent in between two boots is a turn somebody has to read.
    this.persist();
    this.writeNow();
    return item;
  }

  // The assistant's answer is prose plus, maybe, command lines. Only the command lines are actions, and every
  // one of them is read: a turn writes its SPAWN, its TO, its NOTE and its RULE on separate lines, and the run
  // stream opens a text line per paragraph, so the whole reply — not the paragraph it ended on — is what the
  // action lines have to be read from. Reading the last paragraph alone (which is what `lastProse` returns)
  // carried out whatever the turn put last and silently dropped everything above it: measured on the live
  // panel, a SPAWN and a TO vanished with no job, no alert and no journal line while the NOTE under them
  // applied normally.
  harvest(job) {
    // One turn, one harvest: see `harvested` in the constructor. The mark is taken before any action runs, so a
    // crash mid-way cannot replay the same spawn on the next start either.
    if (!job?.id || this.harvested.has(job.id)) return;
    const answer = turnProse(job.lines);
    if (!answer) return;
    this.harvested.add(job.id);
    if (this.harvested.size > 50) this.harvested = new Set([...this.harvested].slice(-50));
    this.persist();
    const actions = parseActions(answer);
    // THE INTENT IS ON DISK BEFORE ANY EFFECT. Every line the harvest parsed is journalled here, before a single
    // action runs, so a store that answers ok and drops the change (or a process that dies mid-turn) leaves a
    // record the reconciliation can judge. The id is stable per line, so a re-harvest of the same stored turn
    // returns the existing entries instead of duplicating them.
    this.journalCommandIntents(job, actions, answer);
    // The ledger is opened BEFORE the "nothing to do" return below, and that order is load-bearing: a turn whose
    // only command lines were near misses has no actions at all, and it is exactly the turn the old path forgot
    // about. Opening it also writes the `command-unparsed` lines, the one record a dropped line can leave.
    const audit = this.openAudit(job, answer);
    // ...and EVERY SPAWN line leaves a record whether or not that ledger is switched on: `commandAudit` defaults to
    // off, and the 2026-11-28 defect is exactly a SPAWN line that produced no job, no refusal and no journal line.
    this.journalSpawnIntake(job, actions);
    // ...and every RULE line the grammar could not read leaves its own record. A turn whose only line is a
    // malformed `RULE:` used to return as "nothing to do": no rule, no refusal, no journal line.
    this.journalRuleIntake(job, actions);
    // EVERY kind the grammar can produce is listed here, and MESSAGE/QUEUE are why it is spelled out rather than
    // counted: a turn whose only line is `MESSAGE #2 | …` used to return here as "nothing to do" — the Director's
    // message was read, audited and never sent. A kind added to `parseActions` belongs in this list on the same day.
    if (
      !actions.to.length && !actions.steer.length && !actions.watch.length && !actions.note.length && !actions.initiativeNote.length &&
      !actions.spawn.length && !actions.rule.length && !actions.charter.length && !actions.restart.length &&
      !actions.todo.length && !actions.queue.length && !actions.message.length
    ) {
      if (audit) this.settleAudit(audit);
      this.reconcileCommandAudit(job);
      return;
    }
    return this.applyActions(job, actions, audit);
  }

  // ---- the command audit store ---------------------------------------------------------------------------------
  // One entry per action line, journalled before the effect. The fields and the reconciliation live in
  // ./command-audit.js; this class owns WHICH stores are read and WHICH assistant wrote the line.
  //
  // THE LIMIT: a line lost to a restart BEFORE this parser sees the turn never reaches this module, so nothing here
  // can audit it. This covers the accepted-but-not-applied class: the panel read the line, answered, and the store
  // it meant to change does not hold the change.

  // The parse a line is journalled with. For every kind but SPAWN the verb is the grammar's own kind. A SPAWN is
  // split into `spawn` (a cut) and `spawnIn` (a run in a standing tree), because the two are reconciled against
  // different things: a job in the named tree vs a job in the tree the line cut.
  commandAuditParsed(kind, item, job, occurrence) {
    if (!item) return null;
    const target = (ref) => {
      try {
        return typeof this.assistantRef === "function" ? this.assistantRef(ref) : null;
      } catch {
        return null;
      }
    };
    switch (kind) {
      case "spawn": {
        const prompt = String(item.prompt || "");
        return {
          target: String(item.target || ""),
          existing: item.existing === true,
          from: item.from || null,
          phrase: item.phrase || null,
          kind: item.kind || null,
          taskId: Number(item.taskId) > 0 ? Number(item.taskId) : null,
          rowId: Number(item.rowId) > 0 ? Number(item.rowId) : null,
          prompt: clip(prompt, 400),
          promptChars: prompt.length,
        };
      }
      case "queue": {
        const text = String(item.text || "").trim();
        const who = target(item.assistant);
        const title = clip(text, TASK_TITLE_MAX);
        const detail = text.length > title.length ? clip(text, TASK_DETAIL_MAX) : "";
        return {
          assistant: String(item.assistant || ""),
          assistantId: who?.id || null,
          text,
          title,
          detail,
          carriedKey: this.carryKeyFor(job, "queue", occurrence),
        };
      }
      case "message": {
        const who = target(item.assistant);
        return {
          assistant: String(item.assistant || ""),
          assistantId: who?.id || null,
          thread: who?.threadId || null,
          text: String(item.text || ""),
        };
      }
      case "note":
        return { text: String(item || "") };
      case "rule":
      case "charter":
        return { text: String(item || "") };
      case "todo":
        return { ...item };
      default:
        return { ...item };
    }
  }

  // The store reads the reconciliation uses. Each one reads the store, never a route reply.
  commandAuditReads() {
    const assistantId = (id) => String(id || "").trim() || PRIMARY_ASSISTANT;
    const tasksOf = (id) => {
      try {
        const rec = this.assistantRecord(assistantId(id));
        if (!rec) return [];
        return readQueueFile(this.queuePathOf(rec)).tasks || [];
      } catch {
        return [];
      }
    };
    return {
      jobs: () => {
        try {
          return this.jobs.list() || [];
        } catch {
          return [];
        }
      },
      tasks: (id) => tasksOf(id),
      // THE ROW ONE LINE NAMED (queue row 1369). The reconciler reads it for the cut the panel wrote AT the cut - the
      // record that survives a restart, a sandbox copy or a second panel, which the job list does not. Null when the
      // assistant's queue cannot be read, so a missing file leaves the job-store judgment exactly as it was.
      row: (id, rowId) => {
        const want = Number(rowId);
        if (!Number.isFinite(want) || want <= 0) return null;
        return tasksOf(id).find((t) => Number(t.id) === want) || null;
      },
      journal: () => this.journal || [],
      watches: (id) => {
        try {
          return this.watchesFor(assistantId(id)) || [];
        } catch {
          return [];
        }
      },
      todos: (where) => {
        if (!this.todos || typeof this.todos.listAt !== "function") return null;
        let key = this.todos.listAt(where)?.key || null;
        if (!key && typeof this.todos.resolve === "function") {
          const found = this.todos.resolve(where);
          if (found?.ok) key = found.key;
        }
        if (!key) return null;
        // THE STORE, NOT THE RESOLUTION, ANSWERS "IS THERE A LIST HERE" (row 1111). A key a name resolves to is not
        // a list - only an add creates one - so a status line aimed at a tree with no list is refused by the store
        // and has to read as no list here too: judging it against an empty `items` array called a DROP applied.
        if (typeof this.todos.list === "function" && !this.todos.list(key)) return null;
        return { key, items: this.todos.items(key) || [] };
      },
      rules: (id) => {
        try {
          return this.rulesFor(assistantId(id)) || [];
        } catch {
          return [];
        }
      },
      card: (id) => {
        try {
          return typeof this.jobs.get === "function" ? this.jobs.get(String(id)) : null;
        } catch {
          return null;
        }
      },
      restart: () => {
        try {
          const file = this.config?.restartFile || path.join(path.dirname(this.file), "restart.json");
          const raw = JSON.parse(readFileSync(file, "utf8"));
          return { queued: Array.isArray(raw?.queued) ? raw.queued : [], consumed: Array.isArray(raw?.consumed) ? raw.consumed : [] };
        } catch {
          return { queued: [], consumed: [] };
        }
      },
      charter: (id) => {
        try {
          return String(this.charterTextFor(assistantId(id)) || "");
        } catch {
          return "";
        }
      },
      alerts: () => this.alerts || [],
      // THE SPAWN DEBT A LINE OWES (queue row 1177): the panel's own record that a cut was taken up and has not
      // answered. The audit's cut window is for a cut that has NOT answered, so a debt the panel already settled
      // `failed`/`skipped`/`landed`/`parked` is a verdict and is judged at once, never held open.
      spawnDebt: (entry) => {
        try {
          return typeof this.spawnDebtOf === "function" ? this.spawnDebtOf(entry) : null;
        } catch {
          return null;
        }
      },
      // THE JOB STORE'S OWN WRITE STATE (queue row 1803): an absence verdict has to say whether the store it read was
      // settled or still holding a write it accepted. `persistState()` is the store's own publication of that fact
      // (lib/jobs/persist.js, served on /api/stats as jobs.persist); a jobs object that does not carry it answers
      // null, and the verdict says the store did not report its own state rather than guessing one.
      jobsState: () => {
        try {
          const state = typeof this.jobs.persistState === "function" ? this.jobs.persistState() : null;
          if (!state) return null;
          const armed = Boolean(state.armed);
          const pending = Boolean(state.pending);
          const inFlight = Number(state.inFlight) || 0;
          return {
            settling: armed || pending || inFlight > 0,
            armed,
            pending,
            inFlight,
            why: armed
              ? "a write is armed, inside its debounce window"
              : inFlight > 0
                ? `a write is in flight (${inFlight})`
                : pending
                  ? `a snapshot has been owed since ${state.pending?.at || "(no clock)"}`
                  : null,
            lastWriteAt: state.lastWrite?.at || null,
          };
        } catch {
          return null;
        }
      },
      initiativeNote: (parsed, entry) => {
        if (!this.initiatives || typeof this.initiatives.findForRef !== "function" || typeof this.initiatives.notesFor !== "function") return null;
        const found = this.initiatives.findForRef(String(parsed.initiative || ""));
        if (!found || !found.ok) return { state: "MISSING", field: "initiative", showed: found?.error || "no such initiative" };
        const notes = this.initiatives.notesFor(found.initiative.id) || [];
        const hit = notes.find((n) => String(n.text || "") === String(parsed.text || "") && (!n.by || n.by === entry.assistantId));
        return hit ? true : { state: "MISSING", field: "initiative.note", showed: `${found.initiative.title} holds no note with that text from ${entry.assistantId}` };
      },
      now: () => this.nowMs(),
    };
  }

  // ONE ROW, BY ITS OWN ID, from the queue the line named (queue row 1369). The wake doors read it before they ask
  // an author to write a line again; a row that cannot be read answers null, which leaves the notice as it was.
  taskRowOf(assistantId, id) {
    const want = Number(id);
    if (!Number.isFinite(want) || want <= 0) return null;
    try {
      const rec = this.assistantRecord(String(assistantId || "").trim() || PRIMARY_ASSISTANT);
      if (!rec) return null;
      return (readQueueFile(this.queuePathOf(rec)).tasks || []).find((t) => Number(t.id) === want) || null;
    } catch {
      return null;
    }
  }

  // The baseline a line is judged against: the ids and shas that existed BEFORE this turn, so a store that
  // already held a similar row or rule cannot make a dropped line read as applied.
  commandAuditBaseline(assistantId, kind, parsed) {
    const baseline = {
      journalSeq: Number(this.journalSeq) || 0,
      jobIds: (() => {
        try {
          return (this.jobs.list() || []).map((j) => String(j.id));
        } catch {
          return [];
        }
      })(),
      charterSha: createHash("sha256").update(String(this.charterTextFor(assistantId) || "")).digest("hex"),
    };
    if (kind === "rule") baseline.ruleIds = (this.rulesFor(assistantId) || []).map((r) => String(r.id));
    if (kind === "watch") baseline.watchIds = (this.watchesFor(assistantId) || []).map((w) => String(w.id));
    if (kind === "restart") {
      const rec = this.commandAuditReads().restart();
      baseline.restartIds = [...(rec.queued || []), ...(rec.consumed || [])].map((r) => String(r?.id || ""));
    }
    if (kind === "queue" && parsed?.assistantId) {
      try {
        const rec = this.assistantRecord(parsed.assistantId);
        baseline.taskIds = rec ? (readQueueFile(this.queuePathOf(rec)).tasks || []).map((t) => String(t.id)) : [];
      } catch {
        baseline.taskIds = [];
      }
    }
    if (kind === "todo") {
      baseline.todoIds = (() => {
        try {
          const lists = this.todos?.lists;
          if (!lists || typeof lists.values !== "function") return [];
          return [...lists.values()].flatMap((list) => (list.items || []).map((item) => String(item.id))).slice(-500);
        } catch {
          return [];
        }
      })();
    }
    if (kind === "answer" && parsed?.card) {
      const card = this.commandAuditReads().card(parsed.card);
      baseline.ownerAskState = card?.question?.ownerAsk?.state || null;
    }
    return baseline;
  }

  // Journal every command line the grammar parsed, in line order. A line the grammar could not read is recorded
  // as `parsed: null` and refused at journal time with the parser's own reason, because nothing was ever going to
  // be done with it.
  journalCommandIntents(job, actions, answer) {
    if (!this.commandAudit || !job?.id) return 0;
    const lines = scanCommands(answer);
    if (!lines.length) return 0;
    const counters = new Map();
    const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
    let written = 0;
    for (const line of lines) {
      const kind = String(line.kind || "");
      const occurrence = counters.get(kind) || 0;
      counters.set(kind, occurrence + 1);
      const item = Array.isArray(actions?.[kind]) ? actions[kind][occurrence] : null;
      const parsed = item ? this.commandAuditParsed(kind, item, job, occurrence) : null;
      const verb = kind === "spawn" ? (parsed?.existing ? "spawnIn" : "spawn") : kind;
      const raw = String(String(answer || "").split(/\r?\n/)[line.index] ?? line.line).trim();
      const entry = this.commandAudit.journal({
        assistantId: who,
        thread: String(job.thread || "") || null,
        runId: String(job.runId || job.run?.id || "") || null,
        turn: String(job.id),
        verb,
        raw,
        parsed,
        at: nowIso(),
        lineIndex: line.index,
        occurrence,
        baseline: parsed ? this.commandAuditBaseline(who, kind, parsed) : {},
        ...(parsed ? {} : { state: "refused", reason: "the grammar did not read this line" }),
      });
      if (entry) written += 1;
    }
    return written;
  }

  // Reconcile one turn's entries against the stores, after the harvest's async actions have settled. The route's
  // reply is never consulted: MISSING means the store itself does not hold what the line asked for, and `field`
  // names the one field that disagreed.
  //
  // A LINE THE READER COULD NOT READ IS NOT A LOST LINE (queue row 1085). `reconcileGuarded` turns a throwing
  // reader into `unverified` with the error text, and an unverified entry is picked up again by the next pass -
  // the reconciler's own crash used to be recorded as MISSING, which told the author to re-issue a line that had
  // landed (four TODO rows on 2026-12-10, per the audit's own note).
  reconcileCommandAudit(job) {
    if (!this.commandAudit || !job?.id) return [];
    const entries = this.commandAudit
      .forTurn(String(job.id))
      .filter((e) => COMMAND_AUDIT_RETRYABLE.includes(e.state));
    if (!entries.length) return [];
    const read = this.commandAuditReads();
    const updates = [];
    const changed = [];
    for (const entry of entries) {
      const out = reconcileGuarded(entry, read);
      const patch = {
        state: out.state,
        field: out.field || null,
        showed: out.showed || null,
        reason: out.reason || null,
        // WHAT AN APPLIED LINE NAMED (queue row 1101): the job it created or the card that holds it, so the entry
        // can be read back as "this run exists", not as a bare verdict.
        jobId: out.jobId || null,
        cardId: out.cardId || null,
        // THE CUT READS (queue row 1177): how many times the store has been read for a line whose cut has not
        // answered, and when. Persisted, so a boot continues the count and the eventual notice can name it.
        cutReads: Number(out.cutReads) || 0,
        cutReadAt: out.cutReadAt || null,
        // THE READ AN ABSENCE WAS TAKEN AGAINST (queue row 1803): the instant of the first read, the instant of the
        // confirming re-read, how many reads the verdict rested on, the store's own state, and which of the three
        // absences it claims. They ride the entry so a card, a digest or a later reader can check the verdict's
        // evidence instead of trusting its conclusion.
        readAt: out.readAt || null,
        reReadAt: out.reReadAt || null,
        reads: Number(out.reads) || 0,
        storeState: out.storeState || null,
        absence: out.absence || null,
        reconciledAt: nowIso(),
      };
      updates.push({ id: entry.id, patch });
      changed.push({ ...entry, ...patch });
    }
    this.commandAudit.updateMany(updates);
    for (const entry of changed) {
      if (entry.state === "MISSING") this.raiseCommandAuditAlert(entry);
      // A refusal and an unverified line do not raise the MISSING card, and a line that WAS missing and is now
      // merely unverified keeps its card open: the reader failed, so nothing has been learned that could close it.
      else if (entry.state === "applied" && entry.alertedAt) this.closeCommandAuditAlert(entry);
      else if (entry.state === "unresolved") this.journalSpawnCutUnresolved(entry);
      // AND A SPAWN-FAMILY LINE THAT DID NOT LAND WAKES ITS AUTHOR (queue row 1100). This is the judgment row 1101
      // put here - the store read back, `jobId` named or not - and the wake reads it rather than deciding again.
      // An `unresolved` line wakes nobody (queue row 1177): the window is still open.
      this.wakeSpawnNotApplied(entry);
    }
    this.emit();
    return changed;
  }

  /**
   * A SPAWN-FAMILY LINE THE STORE DOES NOT HOLD THE CHANGE FOR WAKES ITS AUTHOR (queue row 1100). The judgment is row
   * 1101's: `reconcileSpawn` reads the run store back and answers `applied` only when it can NAME the job or the card
   * the line made. Everything else - MISSING, or a refusal the panel wrote in words without a card - is a line that
   * became nothing, and this is how its author hears it.
   *
   * NOT `applied`, and not `unverified` either: an applied line has its run, and an unverified one was never judged
   * (nothing is known, so there is nothing to repair). A refusal that already woke its author carries `remedyWokeAt`,
   * and the shared stamp inside `wakeDroppedSpawn` stands this path down, so one line is one wake whichever door
   * reached it first. NOT `unresolved` either (queue row 1177): that line's cut window is still open, and the notice
   * says "nothing was started" only after the window has closed with the store still empty - which is why the MISSING
   * walk carries the read-back as evidence.
   */
  wakeSpawnNotApplied(entry) {
    if (!entry || typeof this.wakeDroppedSpawn !== "function") return null;
    if (entry.verb !== "spawn" && entry.verb !== "spawnIn") return null;
    const state = String(entry.state || "");
    if (state !== "MISSING" && state !== "refused") return null;
    const p = entry.parsed || {};
    const row = Number(p.taskId) > 0 ? Number(p.taskId) : Number(p.rowId) > 0 ? Number(p.rowId) : rowIdNamed(entry.raw);
    // A ROW THAT IS DONE OWES NOTHING, AND NO WAKE MAY ASK FOR IT AGAIN (queue row 1369). This is the structural half
    // of the guard: the notice's closing instruction is "write the corrected line in your next reply", and on a closed
    // row that instruction is a second worker on merged work. The check is the row's own state, read from the store
    // the panel writes when a row closes - not a hope that the row will not be done, and not a sentence adjustment
    // somewhere downstream that a second caller could skip. Measured 2026-12-21: rows 1364 and 1358 were both `done`
    // with their cuts recorded, and a notice told the author to write both lines again.
    const rowRec = row > 0 ? this.taskRowOf(entry.assistantId || PRIMARY_ASSISTANT, row) : null;
    if (rowIsClosed(rowRec)) {
      this.journalAdd(
        "spawn-dropped-settled",
        entry.thread || null,
        `turn ${entry.turn || "unknown"}: a ${entry.verb === "spawnIn" ? "SPAWN IN" : "SPAWN"} line naming row #${row} was judged ${state}, but the row reads done - nothing is owed to it, so nobody was told to write the line again`,
      );
      return null;
    }
    const reason = String(entry.reason || entry.showed || "").trim();
    // THE EVIDENCE THE NOTICE CARRIES (queue row 1177): the number of reads a cut window had before the line was
    // called dropped. A notice with no read-back is a direct observation (an unreadable line, a start that answered
    // no run); a notice WITH one is the store read across the whole window and found empty.
    const reads = Number(entry.cutReads) || 0;
    const readback = reads > 0 ? { reads, windowMs: SPAWN_CUT_WINDOW_MS } : null;
    return this.wakeDroppedSpawn({
      rawLine: String(entry.raw || ""),
      reason,
      remedy:
        state === "MISSING"
          ? "the panel read the line and the store does not hold what it asked for: write the line again, or correct the field the reason names"
          : "the line was refused with the reason above: write the corrected line in your next reply",
      rowId: row,
      form: entry.verb === "spawnIn" ? "SPAWN IN" : "SPAWN",
      code: `audit-${state.toLowerCase()}`,
      turnId: entry.turn || null,
      who: entry.assistantId || PRIMARY_ASSISTANT,
      auditId: entry.id || null,
      readback,
    });
  }

  /**
   * A CUT THAT HAS NOT ANSWERED IS NOT A DROPPED LINE (queue row 1177), journalled once - on the FIRST store read
   * that finds nothing - so the board says "not yet resolved" where it used to say nothing (or, worse, "nothing was
   * started"). The author is woken by nobody: the audit's own state carries the retry, and the digest lists MISSING
   * lines only.
   */
  journalSpawnCutUnresolved(entry) {
    if (!entry || Number(entry.cutReads) !== 1) return null;
    if (entry.verb !== "spawn" && entry.verb !== "spawnIn") return null;
    const minutes = Math.round(SPAWN_CUT_WINDOW_MS / 60_000);
    return this.journalAdd(
      "spawn-cut-unresolved",
      entry.thread || null,
      `turn ${entry.turn || "unknown"}: the ${entry.verb === "spawnIn" ? "SPAWN IN" : "SPAWN"} line is NOT YET RESOLVED - ${clip(entry.showed || "the job store holds nothing for it yet", 220)}; the store is read again over the ${minutes}-minute cut window, and nothing is re-issued while it is open`,
    );
  }

  // The board alert for a MISSING line. One per entry, rewritten in place while the entry stays missing, and
  // closed when a later reconcile finds the store now holds the change.
  raiseCommandAuditAlert(entry) {
    if (!entry?.id) return null;
    // A CLOSED ROW OWES NOTHING, SO IT GETS NO CARD EITHER (queue row 1369). This is the always-on notice a reader
    // actually clicks, and a MISSING verdict about a row that is already done asks him to reopen finished work. The
    // row's state is the same read the wake door makes; a row that cannot be read leaves the card as it was.
    if (entry.verb === "spawn" || entry.verb === "spawnIn") {
      const p = entry.parsed || {};
      const id = Number(p.taskId) > 0 ? Number(p.taskId) : Number(p.rowId) > 0 ? Number(p.rowId) : rowIdNamed(entry.raw);
      if (id > 0 && rowIsClosed(this.taskRowOf(entry.assistantId || PRIMARY_ASSISTANT, id))) {
        this.journalAdd(
          "spawn-dropped-settled",
          entry.thread || null,
          `turn ${entry.turn || "unknown"}: a ${entry.verb === "spawnIn" ? "SPAWN IN" : "SPAWN"} line naming row #${id} was judged ${entry.state}, but the row reads done - no MISSING card is raised for it`,
        );
        return null;
      }
    }
    const key = `command-missing|${entry.id}`;
    const verb = String(entry.verb || "command").toUpperCase();
    // The module's own formatter, so the verb is not written twice: a raw `QUEUE assistant-1 | ...` has to read
    // `your turn wrote QUEUE assistant-1 | ...`, not `QUEUE QUEUE assistant-1 | ...`.
    const warning = warningLine(entry);
    const title = `turn ${entry.turn || "(unknown)"} · ${verb} line MISSING`;
    const detail = warning;
    const evidence = [
      { label: "turn", value: String(entry.turn || "(unknown)") },
      { label: "verb", value: verb.toLowerCase() },
      { label: "field", value: String(entry.field || "store") },
      { label: "store shows", value: clip(entry.showed || "no change", 300) },
      { label: "line", value: clip(entry.raw, 300) },
    ];
    let card = this.alerts.find((a) => a.key === key);
    const created = !card;
    if (!card) {
      card = {
        id: randomUUID().slice(0, 8),
        key,
        rule: "command-missing",
        severity: "bad",
        thread: entry.thread || null,
        turnId: entry.turn || null,
        title,
        detail,
        evidence,
        at: nowIso(),
        status: "open",
        level: "alert",
        assistantId: entry.assistantId || PRIMARY_ASSISTANT,
        auditId: entry.id,
        warning,
      };
      this.alerts.push(card);
      if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    } else {
      card.title = title;
      card.detail = detail;
      card.evidence = evidence;
      card.status = "open";
      card.at = nowIso();
      card.assistantId = entry.assistantId || card.assistantId || PRIMARY_ASSISTANT;
      card.warning = warning;
    }
    if (created) {
      this.journalAdd(
        "command-missing",
        entry.thread || null,
        `${warning} (turn ${entry.turn || "unknown"}, ${entry.field || "store"})`,
      );
      this.commandAudit.mark(entry.id, { alertedAt: nowIso() });
    }
    this.persist();
    this.emit();
    return card;
  }

  // A later reconcile of the same entry closes its card: a red card about a line that has since landed is a
  // warning nobody can act on.
  closeCommandAuditAlert(entry) {
    if (!entry?.id) return null;
    const card = this.alerts.find((a) => a.key === `command-missing|${entry.id}` && a.status === "open");
    if (!card) return null;
    card.status = "done";
    card.closedAt = nowIso();
    this.journalAdd("command-settled", entry.thread || null, `turn ${entry.turn || "unknown"}: ${String(entry.verb || "command").toUpperCase()} is accounted for now - the card is closed`);
    this.persist();
    this.emit();
    return card;
  }

  // Pending entries older than the settle window are re-read on every sentry pass. This is the crash path: the
  // intent reached the parser and the file, the process died before the effect, and the next process judges it.
  // UNVERIFIED ENTRIES ARE THIS SAME PASS'S WORK (queue row 1085): they were never judged, so they come round again
  // on the store's own (longer) clock rather than being left as a permanent verdict about the author's line.
  reconcilePendingCommandAudit(now = this.nowMs(), olderThanMs = 30_000) {
    if (!this.commandAudit) return [];
    const pending =
      typeof this.commandAudit.awaitingReconcile === "function"
        ? this.commandAudit.awaitingReconcile({ pendingOlderThanMs: olderThanMs, now })
        : this.commandAudit.pendingOlderThan(olderThanMs, now);
    if (!pending.length) return [];
    const byTurn = new Map();
    for (const entry of pending) {
      if (!entry.turn) continue;
      if (!byTurn.has(entry.turn)) byTurn.set(entry.turn, []);
      byTurn.get(entry.turn).push(entry);
    }
    const out = [];
    const read = this.commandAuditReads();
    const updates = [];
    for (const [turn, entries] of byTurn) {
      for (const entry of entries) {
        const verdict = reconcileGuarded(entry, read);
        const patch = {
          state: verdict.state,
          field: verdict.field || null,
          showed: verdict.showed || null,
          reason: verdict.reason || null,
          jobId: verdict.jobId || null,
          cardId: verdict.cardId || null,
          // THE CUT READS (queue row 1177), carried exactly as the harvest's own patch carries them.
          cutReads: Number(verdict.cutReads) || 0,
          cutReadAt: verdict.cutReadAt || null,
          reconciledAt: nowIso(),
        };
        updates.push({ id: entry.id, patch });
        out.push({ ...entry, ...patch });
      }
    }
    this.commandAudit.updateMany(updates);
    for (const entry of out) {
      if (entry.state === "MISSING") this.raiseCommandAuditAlert(entry);
      else if (entry.state === "applied" && entry.alertedAt) this.closeCommandAuditAlert(entry);
      else if (entry.state === "unresolved") this.journalSpawnCutUnresolved(entry);
      // The crash path's own verdict gets the same wake as the harvest's (queue row 1100): the process died before
      // the line became anything, and the author is told once when the next pass judges it. An `unresolved` line
      // wakes nobody: its cut window is still open (queue row 1177).
      this.wakeSpawnNotApplied(entry);
    }
    return out;
  }

  // The missing lines one assistant reads in its NEXT preamble. This is the same place the board's sweep notice
  // rides, and it names the assistant that wrote the line so a second assistant's turn never sees #1's warning.
  commandAuditWarningLines(assistantId) {
    if (!this.commandAudit) return [];
    return this.commandAudit
      .missingFor(String(assistantId || PRIMARY_ASSISTANT))
      .slice(-5)
      .map((entry) => `- ${warningLine(entry)}`);
  }

  commandAuditMissingFor(assistantId, verbs = null) {
    if (!this.commandAudit) return [];
    const allow = Array.isArray(verbs) ? new Set(verbs) : null;
    return this.commandAudit.missingFor(String(assistantId || PRIMARY_ASSISTANT)).filter((e) => !allow || allow.has(e.verb));
  }

  // THE LINES THE PANEL COULD NOT READ BACK (queue row 1085). They are said as their own block, apart from MISSING
  // and apart from a refusal, because the only true sentence about them is "nothing is known yet". The per-line
  // wording is `unverifiedLine`, so the three states cannot drift into one voice.
  commandAuditUnverifiedLines(assistantId) {
    if (!this.commandAudit || typeof this.commandAudit.unverifiedFor !== "function") return [];
    return this.commandAudit
      .unverifiedFor(String(assistantId || PRIMARY_ASSISTANT))
      .slice(-5)
      .map((entry) => unverifiedLine(entry));
  }

  // ---- every SPAWN line leaves a record ---------------------------------------------------------------
  // The acceptance half of queue row 401: a SPAWN line the harvest READ must leave a journal line - started,
  // refused, or unparsed with the reason and the line's length. The per-outcome lines below (`spawned`,
  // `spawn-refused`, `spawn-skipped`, `spawn-failed`, `spawn-draft`, `spawn-parked`) cover a line the grammar read;
  // this covers the two that used to vanish: a line the grammar could NOT read, and the turn's own count, so "how
  // many SPAWN lines did that turn write" is a fact in the journal rather than an inference.
  //
  // Deliberately NOT gated on `commandAudit`: that knob defaults to `off` (see `auditMode`), and the defect was a
  // silent drop on a panel with the audit off. It is also not gated on the turn being #1's: `checkSpawns` used to
  // scan only ASSISTANT_THREAD, so a second assistant's turn was never re-read at all - fixed there too.
  journalSpawnIntake(job, actions = {}) {
    const unparsed = (Array.isArray(actions?.unparsed) ? actions.unparsed : []).filter((u) => u && u.kind === "spawn");
    const parsed = Array.isArray(actions?.spawn) ? actions.spawn : [];
    const read = parsed.length;
    for (const u of unparsed) this.journalSpawnIntakeLine(job, u);
    // ...AND EACH ONE WAKES ITS AUTHOR ONCE (queue row 1100). The record above was the whole of what an unparsed line
    // left: a journal line in a ring the author never reads, no job, no card and no wake. The reason the wake carries
    // is `readSpawnLine`'s own sentence - the same reader that decided the line was unreadable - so the grammar is
    // never spelled a second time here.
    for (const u of unparsed) this.wakeUnparsedSpawn(job, u);
    // A brief that hit the parser's own cap is said OUT LOUD: the tail is not carried, and a worker that cannot see
    // the acceptance half of its brief is exactly the silent loss this row is about.
    for (const sp of parsed) {
      if (!sp.promptClipped) continue;
      this.journalAdd(
        "spawn-clipped",
        job?.thread || null,
        `turn ${job?.id || "unknown"}: the SPAWN line for ${clip(sp.target || "(no target)", 60)} was ${Number(sp.lineLength) || 0} characters and its brief was cut to the grammar's ${String(SPAWN_PROMPT_CAP)} characters - the worker does NOT have the tail`,
      );
    }
    if (read || unparsed.length) {
      this.journalAdd(
        "spawn-lines",
        job?.thread || null,
        `turn ${job?.id || "unknown"}: ${read + unparsed.length} SPAWN line${read + unparsed.length === 1 ? "" : "s"} read - ${read} parsed, ${unparsed.length} unparsed${unparsed.length ? " (named above, each with its length and reason)" : ""}`,
      );
    }
    if (read || unparsed.length) this.persist();
    return { read, unparsed: unparsed.length };
  }

  // One unparsed SPAWN line, written down in its own terms. Shared so the harvest and the watchdog (which re-reads a
  // turn the harvest never saw end) cannot say two different things about the same line.
  journalSpawnIntakeLine(job, u) {
    if (!u || u.kind !== "spawn") return null;
    return this.journalAdd(
      "spawn-unparsed",
      job?.thread || null,
      `turn ${job?.id || "unknown"}: a SPAWN line of ${Number(u.length) || 0} characters did not match the grammar, so nothing was started and nothing was refused - ${u.reason} - "${clip(u.line, 160)}"`,
    );
  }

  // The audit entry the harvest journalled for one unparsed SPAWN line, when the store holds it. The parser's own copy
  // of the line is capped at 300 characters and the entry's is capped at 4,000, so this is where the FULL line comes
  // from - and the entry is also the durable half of the wake's dedupe. The head of the parser's copy is a prefix of
  // the entry's bytes (both are the same line, one cut shorter), which is why the head is what matches them.
  spawnIntakeEntry(job, u) {
    if (!this.commandAudit || typeof this.commandAudit.forTurn !== "function" || !job?.id) return null;
    const head = String(u?.line || "").replace(/…$/, "").trim().slice(0, 160);
    if (!head) return null;
    return (
      this.commandAudit
        .forTurn(String(job.id))
        .find((e) => (e.verb === "spawn" || e.verb === "spawnIn") && String(e.raw || "").trim().startsWith(head)) || null
    );
  }

  /**
   * THE UNPARSED SPAWN LINE WAKES ITS AUTHOR, ONCE (queue row 1100). This is the half row 1101 did not fix: a line the
   * grammar cannot read was journalled with its length and reason and then dropped - no job, no card, no refusal, so
   * the one wake the panel already had (a REFUSED line's) could never speak for it.
   *
   * The reason is `readSpawnLine`'s, read from the full line the audit entry kept rather than from the parser's
   * 300-character copy: a long brief cut short can make a different sentence out of the same line, and the author has
   * to be told why the line THEY wrote did not read. When the reader cannot answer for this line at all, the
   * harvest's own reason (which `spawnLineReason` produced, from the same table) is used instead of inventing one.
   *
   * The row is a TOKEN read, not a parse: the line named it, the parser could not read the line, and the wake still
   * has to say which row is waiting. "no row" is the honest answer when the header carries none.
   */
  wakeUnparsedSpawn(job, u) {
    if (!u || u.kind !== "spawn" || typeof this.wakeDroppedSpawn !== "function") return null;
    const entry = this.spawnIntakeEntry(job, u);
    const full = String(entry?.raw || "").trim() || String(u.line || "").trim();
    if (!full) return null;
    const read = readSpawnLine(full);
    const reason = read.ok === false && read.code === "spawn-unparsed" ? read.reason : String(u.reason || "").trim() || read.reason;
    return this.wakeDroppedSpawn({
      rawLine: full,
      reason,
      remedy: read.remedy || "",
      rowId: rowIdNamed(full),
      form: "SPAWN",
      code: "spawn-unparsed",
      turnId: job?.id || null,
      who: this.assistantIdForJob(job) || PRIMARY_ASSISTANT,
      auditId: entry?.id || null,
    });
  }

  /**
   * THE REFUSAL RECORD A SPAWN LINE LEAVES (queue row 1051): the reason, and the LINE REWRITTEN to what the cut
   * would accept, built from the same stores the cut reads - the queue rows, the project's turnover branch and the
   * project's own refs. The harvest's answer for a refused line is this record, and the author's next preamble
   * prints it, so the remedy reaches the one reader that can act on it.
   *
   * The line is re-parsed here rather than taken as fields: the author's own bytes are what is being fixed, and
   * `parseActions` is the reader every other door already trusts. The record is written onto the line's command
   * audit entry (the store the preamble reads) and returned for the board card.
   *
   * READ ONLY: queue files, the project registry, the job store and git refs. Nothing is written but the audit
   * entry's own four fields.
   *
   * @returns {Promise<{line:string|null, why:string, state:boolean, note:string, spec:object, row:object|null}|null>}
   */
  async spawnRefusalRecord({ rawLine = "", refusal = {}, who = null, turnId = null, row = null } = {}) {
    const raw = String(rawLine || "").trim();
    if (!raw) return null;
    const action = parseActions(raw).spawn[0] || null;
    if (!action) return null;
    const spec = spawnSpecFromAction(action);
    const asking = String(who || PRIMARY_ASSISTANT);
    const linkedId = Number(spec.rowId) > 0 ? Number(spec.rowId) : Number(spec.taskId) > 0 ? Number(spec.taskId) : null;
    // THE ROW, from the asking assistant's queue and no other: an id is per assistant, and a foreign row of the same
    // number is somebody else's work.
    let taskRow = row || null;
    if (!taskRow && linkedId) {
      try {
        const rec = typeof this.assistantRef === "function" ? this.assistantRef(asking) : null;
        if (rec) taskRow = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === linkedId) || null;
      } catch {
        taskRow = null;
      }
    }
    let project = null;
    try {
      project = this.resolveProject(spec.existing ? spec.target : spec.project || spec.target) || null;
    } catch {
      project = null;
    }
    const stores = { turnoverBranch: "", branchContaining: "", recordedKind: "", rowQueues: [] };
    if (project) {
      try {
        const key = linkedId ? turnoverRowKey(linkedId, asking) : "";
        stores.turnoverBranch = String(this.jobs?.turnoverBranchFor?.(project.name, key) || "").trim();
      } catch {
        stores.turnoverBranch = "";
      }
      // A `FROM <sha>` IS REFUSED BY NAME, and the only remedy a writer can act on is the branch that sha is on -
      // read from the project's own repo, the store the cut resolves FROM in.
      if ((refusal.code === "from-commit" || refusal.code === "from-missing") && spec.from && typeof this.jobs?.branchContainingSha === "function") {
        try {
          const hit = await this.jobs.branchContainingSha(project.path, spec.from);
          stores.branchContaining = hit?.branch || "";
        } catch {
          stores.branchContaining = "";
        }
      }
      if (refusal.code === "kind-tree" && typeof this.jobs?.treeKindFor === "function") {
        try {
          stores.recordedKind = String(this.jobs.treeKindFor({ tree: spec.target, branch: null })?.kind || "").trim();
        } catch {
          stores.recordedKind = "";
        }
      }
    }
    // EVERY QUEUE THAT HOLDS THE ID: a row id in two queues is quoted qualified (`task <assistant>#<id>`), never bare.
    if (linkedId) {
      for (const rec of this.assistants || []) {
        try {
          if (readQueueFile(this.queuePathOf(rec)).tasks.some((t) => Number(t.id) === linkedId)) stores.rowQueues.push({ assistantId: rec.id, id: linkedId });
        } catch {
          /* an unreadable queue states nothing, which is not the same as holding the row */
        }
      }
    }
    const remedy = spawnRemedyFor({ rawLine: raw, spec, refusal, row: taskRow, project, stores });
    // THE LINE'S OWN AUDIT ENTRY, marked with the remedy: the next preamble prints exactly this. A turn with the
    // audit switched off has no entry, and the record is still returned for the card and the journal.
    if (turnId && this.commandAudit && typeof this.commandAudit.forTurn === "function") {
      try {
        const entry = this.commandAudit.forTurn(String(turnId)).filter((e) => String(e.raw || "") === raw).slice(-1)[0] || null;
        if (entry) {
          const said = String(refusal.reason || remedy.why || "refused");
          this.commandAudit.mark(entry.id, {
            state: "refused",
            showed: said,
            reason: said,
            remedy: remedy.why || String(refusal.remedy || ""),
            remedyLine: remedy.line || null,
          });
        }
      } catch {
        /* the audit is a record; a store that will not write is not a second refusal */
      }
    }
    return { ...remedy, spec, row: taskRow };
  }

  // The panel's own line in a finished turn's transcript: one visible outcome per RULE line, drawn under the words
  // it is about. The console's `push` closes the model's open paragraph first, so the receipt can never be read as
  // part of the reply. Guarded because a harness (or a bare store) may inject a jobs object with no console writer;
  // the journal line is then the only surface, which is still a record rather than silence.
  replyLine(job, text) {
    if (!job || !this.jobs || typeof this.jobs.push !== "function") return null;
    // The job handed to a harvest is the store's own SUMMARY (a copy with `lines` sliced off), so a line pushed
    // onto it would be drawn in a live console and lost by the next reload. Resolve the record the store holds and
    // push there: the receipt has to be in the transcript the reader scrolls back through.
    const stored = typeof this.jobs.get === "function" ? this.jobs.get(job.id) : null;
    return this.jobs.push(stored || job, { kind: "dim", text: `panel: ${text}` });
  }

  // Every RULE line the grammar could NOT read leaves a record: the line, its length, the reason, and the shape to
  // write instead. `RULE:` used to parse as a rule whose whole text was ":" (the pattern backtracked into the
  // separator) and a line the pattern could not read at all was dropped with no rule, no refusal and no line. Both
  // are the same defect from the reader's side: a RULE line that ends in silence.
  journalRuleIntake(job, actions = {}) {
    const unparsed = (Array.isArray(actions?.unparsed) ? actions.unparsed : []).filter((u) => u && u.kind === "rule");
    for (const u of unparsed) {
      const said = `RULE refused: the line of ${Number(u.length) || 0} characters ${u.reason || "does not match the grammar"}. Remedy: end the reply with RULE: <the standing answer> as a plain line; nothing was added.`;
      this.journalAdd("rule-unparsed", job?.thread || null, `turn ${job?.id || "unknown"}: ${said} The line read: "${clip(u.line, 160)}"`);
      this.replyLine(job, said);
    }
    if (unparsed.length) this.persist();
    return unparsed.length;
  }

  // A RULE line that could not be written, in ONE sentence with a reason and a remedy. The `rule-full` message the
  // store throws is not reused: it names the cap but no way out, and a refusal a reader cannot act on is the same
  // dead end as silence.
  ruleRefusalText(err, who) {
    if (err && err.code === "rule-full") {
      return `RULE refused: ${ruleListLabel(this, who)} holds ${RULE_MAX} rules and none the assistant wrote, so there is no oldest assistant rule to bump. Remedy: delete one rule in the Notes tab, then write the RULE line again; nothing was added.`;
    }
    if (err && err.code === "rule-store") return `RULE refused: ${String(err.message || "")}`.trim();
    return `RULE refused: ${String((err && err.message) || err || "the rule could not be written")}. Remedy: read this turn's journal entry for the line, fix the cause, then write the RULE line again; nothing was added.`;
  }

  // Everything a parse did, carried out, with each line's outcome written onto the turn's ledger as it happens.
  //
  // Split from `harvest` for one reason: `commandAudit: enforce` replays the lines nothing accounted for, and a
  // replay has to go through the SAME path or it is a second implementation with its own holes. Every action
  // claims its line before it runs (`claimLine`) and settles it applied or refused where the outcome is decided —
  // inside the body when the body knows (a busy thread, a missing worktree), through `carry`'s failure callback
  // when it throws. A line left `pending` is a line the panel lost, and the audit names it.
  async applyActions(job, actions, audit = null) {
    const carried = [];
    // Whose turn this is, and therefore WHICH settings the lines below are judged at: autonomy, the spawn switch, the
    // whitelists and the command audit belong to the assistant that wrote them. #1's thread resolves to
    // PRIMARY_ASSISTANT, whose settings ARE `this.settings`, so its path through here is unchanged.
    // The run's own assistant: its thread when it is an assistant's turn, else the tree's owner or the stamp its
    // spawner wrote. A WORKER turn has no assistant thread at all, so `assistantIdForThread` alone answered #1 for
    // every line a second assistant's worker ever wrote.
    const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
    const turnSettings = this.settingsFor(who);
    // The Assistant Director is the one role whose vocabulary differs: it may file rows and message assistants
    // (QUEUE / MESSAGE), and it may not talk to a worker (TO) or start one (SPAWN — also off in its profile). The
    // grammar does not offer those lines to it; this is the second half, so a line written anyway is refused out
    // loud rather than carried out as if the role had no boundary.
    const director = this.roleOf(this.assistantRecord(who))?.id === ASSISTANT_DIRECTOR_ID;
    const mark = (kind) => (audit ? claimLine(audit, kind) : null);
    for (const note of actions.note) {
      const line = mark("note");
      carried.push(
        this.carry("note-failed", null, `NOTE: ${clip(note, 100)}`, () => {
          // The pad of the assistant whose turn wrote the line: #1's string in its store, an extra assistant's own
          // notes.md. A NOTE in #3's turn is #3's alone — it used to land in the one string every assistant read.
          // The JOURNAL entry is written FIRST, because the pad line it cuts has to name it: a line over
          // NOTE_LINE_CAP ends in `[cut - full note j42]`, and the entry holds the whole text up to NOTE_TEXT_CAP.
          // The ids are stable and persisted, so the marker still resolves from a later turn or the state route.
          const entry = this.journalAdd("note", null, note, { cap: NOTE_TEXT_CAP, raw: true });
          this.appendNote(who, note, { journalId: entry.id });
          settleLine(line, "applied");
        }, () => settleLine(line, "refused")),
      );
    }
    // INITIATIVE NOTE: one note appended to an initiative's log (lib/initiatives.js `addNote`). The store is injected;
    // a panel that has none refuses the line BY NAME rather than dropping it, because a note the assistant believes
    // was written and was not is worse than a refusal the ledger can count. `who` is the turn's own assistant, so the
    // entry says who remembered it - the whole reason a note carries `by`.
    for (const entry of actions.initiativeNote) {
      const line = mark("initiativeNote");
      carried.push(
        this.carry("initiative-note-failed", null, `INITIATIVE NOTE ${clip(entry.initiative, 60)}`, () => {
          if (!this.initiatives || typeof this.initiatives.addNote !== "function") {
            this.journalAdd("initiative-note-refused", null, "this panel has no initiative store, so the note was not logged");
            settleLine(line, "refused");
            return;
          }
          // A line may name the initiative by id or by its exact title; the store's `findForRef` refuses an ambiguous
          // title by name instead of picking one, because a note on the wrong piece of work is worse than no note.
          const found = typeof this.initiatives.findForRef === "function" ? this.initiatives.findForRef(entry.initiative) : null;
          if (!found || !found.ok) {
            this.journalAdd("initiative-note-refused", null, `INITIATIVE NOTE ${clip(entry.initiative, 80)}: ${found?.error || "no such initiative"}`);
            settleLine(line, "refused");
            return;
          }
          const out = this.initiatives.addNote({ initiative: found.initiative.id, text: entry.text, by: who });
          if (!out.ok) {
            this.journalAdd("initiative-note-refused", null, `${found.initiative.title}: ${out.error}`);
            settleLine(line, "refused");
            return;
          }
          // A duplicate url is one row and is still what the line meant, so it settles `applied`; the journal says so,
          // and a reader is never told a second row was written when the log already held that reference.
          this.journalAdd("initiative-note", found.initiative.id, `${out.changed === false ? "already noted" : "noted"}: ${clip(entry.text, 160)}`);
          settleLine(line, "applied");
        }, () => settleLine(line, "refused")),
      );
    }
    // A rule the assistant writes for itself. The reader's rules are still the reader's: this can add, not
    // edit or delete, and the Notes tab marks which is which. Capped at 40 with the OLDEST rule the
    // assistant wrote trimmed by `addRule` — a reader's rule is never the one that makes room, so an agent that
    // keeps restating itself cannot crowd out the reader's own answers.
    //
    // EVERY LINE ENDS WITH ONE VISIBLE OUTCOME, and the outcome is the SAME sentence in the journal and in the
    // turn's own transcript: added with its id, added with the oldest assistant rule bumped and named, updated in
    // place, or refused with a reason and a remedy. The 19:18Z report on 2026-12-05 was a rule that HAD landed on
    // the writing assistant's record while the reader's check (`/api/state`'s `assistant.rules`, Assistant #1's
    // list) stayed at 40 and nothing in the reply said where it went: a landed rule and a lost one read the same.
    for (const text of actions.rule) {
      const line = mark("rule");
      carried.push(
        this.carry("rule-failed", null, `RULE: ${clip(text, 100)}`, () => {
          let out;
          try {
            // WHOSE rule this is: the assistant whose turn wrote the line (`who`). Without the id the store was
            // always #1's, so a RULE in #2's turn was briefed into #1's turns and absent from #2's own. The write
            // is proved inside `applyRule`; a store that refuses it throws `rule-store` with the list rolled back.
            out = applyRule(this, text, { by: "assistant", assistantId: who });
          } catch (err) {
            const said = this.ruleRefusalText(err, who);
            this.journalAdd(err && err.code === "rule-full" ? "rule-skipped" : "rule-refused", null, said);
            this.replyLine(job, said);
            settleLine(line, "refused");
            return;
          }
          const said = ruleOutcomeText(out);
          this.journalAdd(out.outcome === "duplicate" ? "rule-duplicate" : "rule", null, ruleJournalText(out, { by: "assistant" }));
          this.replyLine(job, said);
          settleLine(line, out.outcome === "duplicate" ? "refused" : "applied");
        }, () => settleLine(line, "refused")),
      );
    }
    // CHARTER: lines — the assistant's own way to write the long tier. Nothing to gate: it writes its own
    // file, and an entry that cannot fit is reported in the journal rather than dropped in silence. WHOSE file:
    // the assistant whose turn wrote the line (`who`), so #5's entry lands in #5's charter and not in #1's.
    for (const entry of actions.charter) {
      const line = mark("charter");
      carried.push(
        this.carry("charter-failed", null, `CHARTER: ${clip(entry, 100)}`, () => {
          // `written:false` has already journalled why (charter-full / charter-failed): that is a refusal, and the
          // ledger has to say the same thing rather than record the call. A `duplicate` is the third outcome: the
          // charter already holds this text, so the postcondition holds and the line is settled applied.
          const out = this.appendCharter(entry, { by: "assistant", kind: "entry", assistantId: who });
          settleLine(line, out && (out.written || out.duplicate) ? "applied" : "refused");
        }, () => settleLine(line, "refused")),
      );
    }
    for (const w of actions.watch) {
      const line = mark("watch");
      carried.push(
        this.carry("watch-failed", w.thread, `WATCH ${w.thread}`, () => {
          if (!this.jobs.firstOfThread(w.thread)) {
            // A watch on a thread that is not on the board is a line that could not be carried out, and saying
            // so is the difference between a dropped action and an action that never existed.
            this.journalAdd("watch-skipped", w.thread, "no such thread on the board");
            settleLine(line, "refused");
            return;
          }
          this.addWatch({ thread: w.thread, title: w.title, minutes: w.minutes, assistantId: who }, "assistant");
          settleLine(line, "applied");
        }, () => settleLine(line, "refused")),
      );
    }
    // ---- TO lines: one delivery per line, one run per thread ----------------------------------------------
    // A TO is keyed like QUEUE and MESSAGE: the turn that wrote it and its place among that turn's TO lines. The
    // key is what a RESTART is answered by. A boot re-emits every stored turn, `harvested` starts empty, and the
    // earlier delivery's job has ENDED by then, so `busyFor` answers "free": on the 05:26:25Z boot the 03:50 TO and
    // the 03:55 landing TO were re-delivered together to wtgui-read-row-169-in-c-users-rope-d2c545, two run rows
    // appeared, and the replayed landing instruction would have re-landed PR #806 (merged at 03:55:40Z).
    //
    // The key alone does not hold for two lines released TOGETHER: `busyFor` is right about the store, but
    // `jobs.create` does not put the run there until it has awaited a session read and a gateway probe, so both
    // lines read "free" before either job exists. `deliverTo` claims the thread synchronously before the send, and
    // that claim is what makes the guard authoritative instead of advisory.
    for (let ti = 0; ti < actions.to.length; ti += 1) {
      const to = actions.to[ti];
      const line = mark("to");
      const key = this.carryKeyFor(job, "to", ti);
      if (director) {
        this.journalAdd(
          "to-refused",
          to.thread,
          `the Assistant Director does not reply to a worker (${clip(to.text, 120)}) - talk to the assistant that owns the row with MESSAGE <assistant> | <text>`,
        );
        settleLine(line, "refused");
        continue;
      }
      carried.push(
        this.carry(
          "send-failed",
          to.thread,
          `TO ${to.thread}: ${clip(to.text, 100)}`,
          () => this.deliverTo({ to, job, key, who, line, autonomy: turnSettings.autonomy }),
          () => settleLine(line, "refused"),
        ),
      );
    }
    // ---- STEER lines: the RUN already in flight, and never a second one -----------------------------------
    //
    // A STEER is the one action whose whole point is that it cannot start anything: it resolves the live job on the
    // thread, takes the run id from that job, and posts to `/v1/runs/{id}/steer` through lib/assistant/steer.js. There
    // is no fallback to a TO and no retry as a new run - a refused steer settles `refused` with the remedy in the
    // journal, because "nothing happened" is the truth and a second worker on the same files is the defect.
    //
    // The gateway answers one of two ways and both are written down: DELIVERED is `applied` (the worker will read it at
    // its next tool boundary), while PENDING is settled `refused` - the text did NOT reach the worker, so a ledger that
    // counted it applied would be the exact lie the row forbids.
    for (let si = 0; si < (actions.steer || []).length; si += 1) {
      const st = actions.steer[si];
      const line = mark("steer");
      const key = this.carryKeyFor(job, "steer", si);
      if (director) {
        this.journalAdd(
          "steer-refused",
          st.thread,
          `the Assistant Director does not steer a worker (${clip(st.text, 120)}) - talk to the assistant that owns the row with MESSAGE <assistant> | <text>`,
        );
        settleLine(line, "refused");
        continue;
      }
      carried.push(
        this.carry(
          "steer-failed",
          st.thread,
          `STEER ${st.thread}: ${clip(st.text, 100)}`,
          async () => {
            // A stored turn re-read after a restart is not a second instruction: the ledger key answers for it, the
            // same way a TO's replay is refused.
            const before = this.carriedLine(key);
            if (before) {
              this.journalAdd(
                "steer-replay-refused",
                st.thread,
                `STEER ${st.thread}: the line turn ${before.turnId || job?.id || "(unknown)"} wrote was already carried out once (${before.outcome || "recorded"}), so it was not sent again - write a new STEER line if the run still needs it`,
              );
              settleLine(line, "refused");
              return;
            }
            const out = await steerLiveRun({
              jobs: this.jobs,
              thread: st.thread,
              text: st.text,
              by: who,
              rowId: Number(job?.queueRow) > 0 ? Number(job.queueRow) : null,
            });
            if (!out || out.ok !== true) {
              // The refusal already carries its own remedy sentence; it is journalled verbatim so the reader reads
              // the same words the line would have been refused with anywhere else.
              this.journalAdd("steer-refused", st.thread, String((out && out.error) || "the steer was refused"));
              this.replyLine(job, String((out && out.error) || "STEER refused: the steer was refused."));
              this.noteCarriedLine(key, { kind: "steer", who, job, target: st.thread, outcome: "refused" });
              settleLine(line, "refused");
              return;
            }
            const applied = out.outcome === STEER_DELIVERED;
            this.noteCarriedLine(key, { kind: "steer", who, job, target: st.thread, outcome: String(out.outcome || "").toLowerCase(), ref: out.runId });
            this.journalAdd(
              applied ? "steered" : "steer-pending",
              st.thread,
              `${out.outcome}: ${clip(out.text, 200)} - run ${out.runId} via ${out.endpoint}`,
            );
            this.replyLine(job, `STEER ${st.thread}: ${out.outcome} - ${out.note}`);
            // THE ROW THAT ASKED FOR THE RUN hears the same answer, so a pending steer cannot be read as success on
            // the queue card either. The write is best effort: a row that moved or was closed is journalled, not
            // retried, because the steer itself already happened one way or the other.
            if (Number(job?.queueRow) > 0) {
              try {
                const noted = this.queueMutate(
                  job.assistantId || who,
                  "note",
                  { id: Number(job.queueRow), detail: out.note, append: true },
                  { by: who },
                );
                if (noted && noted.ok === false) this.journalAdd("steer-row-note-failed", st.thread, `#${job.queueRow}: ${noted.error || "the row was not written"}`);
              } catch (err) {
                this.journalAdd("steer-row-note-failed", st.thread, `#${job.queueRow}: ${reasonOf(err)}`);
              }
            }
            settleLine(line, applied ? "applied" : "refused");
          },
          () => settleLine(line, "refused"),
        ),
      );
    }
    // ---- ANSWER lines: the owner's answer to a card the reader handed it ----------------------------------
    //
    // The reader can hand a parked card to an assistant (`Ask owner`), and that assistant answers it with this line.
    // The delivery goes through `deliverClarifyAnswer`, so it lands exactly where the reader's own answer lands: the
    // parked run, or a reply on the asking thread when the run has ended. Five things are refused BY NAME, because a
    // line that did nothing and said nothing is the defect this grammar exists to stop: a card that is gone, a card
    // that is not with an owner, a card handed to ANOTHER assistant, a card whose cap has passed, and the
    // no-preference answer (the owner was asked to decide, not to decline).
    for (let ai = 0; ai < (actions.answer || []).length; ai += 1) {
      const a = actions.answer[ai];
      const line = mark("answer");
      const key = this.carryKeyFor(job, "answer", ai);
      carried.push(
        this.carry(
          "answer-failed",
          null,
          `ANSWER ${a.card}: ${clip(a.text, 100)}`,
          async () => {
            const refuse = (why, thread = null) => {
              this.journalAdd("answer-refused", thread, why);
              this.noteCarriedLine(key, { kind: "answer", who, job, target: a.card, outcome: "refused" });
              settleLine(line, "refused");
            };
            // The ledger is the replay guard: a stored turn re-read after a restart must not answer the same card a
            // second time, exactly as a QUEUE line is not filed twice.
            const before = this.carriedLine(key);
            if (before) {
              refuse(`ANSWER ${a.card}: this line was already carried out once (${before.outcome || "recorded"}), so nothing was sent again`);
              return;
            }
            const held = typeof this.jobs.get === "function" ? this.jobs.get(String(a.card)) : null;
            const ownerAsk = held?.question?.ownerAsk || null;
            if (!held?.question) {
              refuse(`ANSWER ${a.card}: that card is not waiting for an answer any more, so nothing was sent`, held?.thread || null);
              return;
            }
            if (ownerAsk?.state !== "asked") {
              refuse(`ANSWER ${a.card}: the card is not with an owner, so a reply line is the way to answer it`, held.thread);
              return;
            }
            if (String(ownerAsk.assistantId || "") !== String(who)) {
              refuse(`ANSWER ${a.card}: the reader asked ${ownerAsk.name || "another assistant"}, not this assistant, so nothing was sent`, held.thread);
              return;
            }
            if (Number(ownerAsk.until) > 0 && Date.now() >= Number(ownerAsk.until)) {
              const back = new Date(Number(ownerAsk.until)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
              refuse(`ANSWER ${a.card}: the card went back to the reader at ${back}, so nothing was sent; a new hand-off is the reader's press, not yours.`, held.thread);
              return;
            }
            if (isNoPreference(a.text)) {
              refuse(`ANSWER ${a.card}: you were asked to decide, so "Doesn't matter" is not an answer this line may give`, held.thread);
              return;
            }
            // A label the card offered is posted VERBATIM, suffix included, because that is what the gateway decodes.
            // Anything else is the owner's own words and goes through the typed-answer path.
            const text = String(a.text || "").trim();
            const offered = (Array.isArray(held.question.choices) ? held.question.choices : []).map((c) => String(c));
            const bare = (s) => s.replace(/\s*\(recommended\)\s*$/i, "").trim().toLowerCase();
            const chosen = offered.find((c) => c === text) || offered.find((c) => bare(c) === bare(text)) || "";
            const out = await this.deliverClarifyAnswer(held.id, chosen || text, {
              requestId: held.question.requestId || null,
              by: who,
              via: "owner",
            });
            if (!out || out.ok !== true) {
              refuse(`ANSWER ${a.card}: ${(out && (out.error || out.why)) || "the answer could not be delivered"}`, held.thread);
              return;
            }
            this.noteCarriedLine(key, { kind: "answer", who, job, target: a.card, outcome: "answered" });
            this.journalAdd("answered-question", held.thread, `“${clip(text, 140)}” by ${who}, at the reader's request`);
            settleLine(line, "applied");
          },
          () => settleLine(line, "refused"),
        ),
      );
    }
    // ---- the Director's two powers -----------------------------------------------------------------------
    // Both are gated on the ROLE, not on a setting: the Director is created with `spawn: off` and no TO line in its
    // grammar, and these two loops are the only place either line can change another assistant's work. A line from
    // any other role is refused by name — the vocabulary is per job, and an assistant that has not been given the
    // job has not been given its powers.
    const directorTarget = (ref, kind = "queue") => {
      const target = this.assistantRef(ref);
      if (!target) {
        this.journalAdd(`${kind}-refused`, null, `no assistant answers to "${clip(ref, 60)}" — name it assistant-2, #2, 2 or its record name`);
        return null;
      }
      if (String(target.id) === String(who)) {
        this.journalAdd(`${kind}-refused`, target.threadId, "that assistant is this turn's own — a director files work into ANOTHER assistant's queue");
        return null;
      }
      return target;
    };
    for (let qi = 0; qi < actions.queue.length; qi += 1) {
      const q = actions.queue[qi];
      const line = mark("queue");
      // The key this line is filed under, computed from the turn and the line's place in it — stable across every
      // re-read of the same stored turn, which is what makes it the idempotency the row needs.
      const key = this.carryKeyFor(job, "queue", qi);
      if (!director) {
        const reason = `only the Assistant Director may file a row into another assistant's queue: “QUEUE ${q.assistant} | ${clip(q.text, 120)}”`;
        this.journalAdd("queue-refused", job.thread, reason);
        settleLine(line, "refused");
        // THE REPAIR TURN AT THE REFUSAL (queue row 1085): the author reads the reason and the line to write instead
        // now, in its own turn, instead of meeting it in a digest hours later. Nothing was filed, so nothing is owed.
        this.wakeRefusedCommand({
          verb: "queue",
          rawLine: String(line?.line || q?.raw || ""),
          reason,
          remedy: "a QUEUE line is the Assistant Director's, so ask the Director to file it, or write the row in your own queue with TODO",
          turnId: job?.id || null,
          who,
        });
        continue;
      }
      carried.push(
        this.carry("queue-failed", null, `QUEUE ${q.assistant}: ${clip(q.text, 100)}`, () => {
          const target = directorTarget(q.assistant);
          if (!target) {
            settleLine(line, "refused");
            // No assistant answers to that name, so there is nothing for the author to wait for: the same repair
            // turn as every other refusal, naming the ref the line wrote.
            this.wakeRefusedCommand({
              verb: "queue",
              rawLine: String(line?.line || q?.raw || ""),
              reason: `no assistant on this panel answers to "${clip(q.assistant, 60)}"`,
              remedy: "name the queue's assistant the way the roster spells it (assistant-2, #2, or its record name), then write the QUEUE line again",
              turnId: job?.id || null,
              who,
            });
            return;
          }
          // A line already carried out once is not filed a second time. This is the re-read the turn-id mark cannot
          // stop: `harvested` holds 50 ids and evicts in harvest order, so a stored Director reply older than that
          // window is read as never harvested, and every QUEUE line in it used to become a brand new row (measured:
          // #268/#269/#270 re-filed six times each over one afternoon).
          const before = this.carriedLine(key);
          if (before) {
            const where = before.ref ? `row #${before.ref}` : "a row it already filed";
            this.journalAdd(
              "queue-replay-refused",
              target.threadId,
              `QUEUE ${target.name}: it was already carried out once (${where}), so this line was not filed again — write a new QUEUE line if the work still needs doing`,
            );
            settleLine(line, "refused");
            return;
          }
          const text = String(q.text || "").trim();
          const title = clip(text, TASK_TITLE_MAX);
          const detail = text.length > title.length ? clip(text, TASK_DETAIL_MAX) : "";
          const out = this.queueMutate(target.id, "add", { title, detail }, { by: who, carriedKey: key });
          if (out && out.duplicate) {
            // The ROW answered, not the ledger: it carries the key of the line that filed it, so a ledger that was
            // pruned, or restored from an older copy, cannot make the panel file this text a second time.
            this.noteCarriedLine(key, { kind: "queue", who, job, target: target.id, outcome: "filed", ref: out.task.id });
            this.journalAdd(
              "queue-replay-refused",
              target.threadId,
              `QUEUE ${target.name}: it was already carried out once (row #${out.task.id}), so this line was not filed again — write a new QUEUE line if the work still needs doing`,
            );
            settleLine(line, "refused");
            return;
          }
          if (!out || out.ok === false) {
            const reason = `nothing was filed in ${target.name}'s queue — ${(out && out.error) || "the queue refused the row"}`;
            this.journalAdd("queue-refused", target.threadId, reason);
            settleLine(line, "refused");
            this.wakeRefusedCommand({
              verb: "queue",
              rawLine: String(line?.line || q?.raw || ""),
              reason,
              remedy: "the row store declined the write, so read the error above and file it by hand if the work still needs doing",
              turnId: job?.id || null,
              who,
            });
            return;
          }
          // The ledger record is written AFTER the row exists, because the row is the durable half: a crash between
          // the two leaves a row that answers the next re-read, and a record with no row would be a refusal of work
          // nobody can point at.
          this.noteCarriedLine(key, { kind: "queue", who, job, target: target.id, outcome: "filed", ref: out.task.id });
          // Two journal lines for one landing, each on the thread it is about: the TARGET's says what it was
          // handed (row id and title first, because a record is read for "what is this row"), and the Director's
          // own says what it sent. They are JOURNAL lines rather than card lines: a target that has never run has
          // no turn for a console to sit in. The journal is the record; the assistant's card does not echo them.
          this.journalAdd(
            "queue-landed",
            target.threadId,
            `#${out.task.id} ${clip(out.task.title, 120)} — filed in this queue by the Assistant Director`,
          );
          this.journalAdd(
            "queue-sent",
            job.thread,
            `QUEUE ${target.name} | #${out.task.id} ${clip(out.task.title, 100)} — filed`,
          );
          settleLine(line, "applied");
        }, () => settleLine(line, "refused")),
      );
    }
    for (let mi = 0; mi < actions.message.length; mi += 1) {
      const m = actions.message[mi];
      const line = mark("message");
      const key = this.carryKeyFor(job, "message", mi);
      if (!director) {
        this.journalAdd(
          "message-refused",
          job.thread,
          `only the Assistant Director may message another assistant: “MESSAGE ${m.assistant} | ${clip(m.text, 120)}”`,
        );
        settleLine(line, "refused");
        continue;
      }
      carried.push(
        this.carry("message-failed", null, `MESSAGE ${m.assistant}: ${clip(m.text, 100)}`, () => {
          const target = directorTarget(m.assistant, "message");
          if (!target) {
            settleLine(line, "refused");
            return;
          }
          // A message already sent from this turn is not sent again. There is no row to write the key into (a
          // MESSAGE creates a job, not a queue row), so the ledger is the record — and the 19:05 boot is why it
          // exists: two replies were re-sent and started two real turns on Assistant #2 exactly like a fresh
          // Director turn would.
          const before = this.carriedLine(key);
          if (before) {
            this.journalAdd(
              "message-replay-refused",
              target.threadId,
              `MESSAGE ${target.name}: it was already carried out once (${before.outcome || "recorded before it was sent"}${before.ref ? ` job ${before.ref}` : ""}), so this line was not sent again — write a new MESSAGE line if it still needs saying`,
            );
            settleLine(line, "refused");
            return;
          }
          const sender = this.assistantRecord(who);
          const senderName = sender?.name || who;
          // The files the sender's turn holds — its own record, the page's block on its prompt, and any
          // Attachment: line this message wrote — through the SAME gate a SPAWN uses. The written text comes
          // back with the panel's format taken out of it, so what travels is the sentence plus a block the
          // panel built from paths it stored, never a path another assistant typed.
          const files = this.messageInheritance(job, m.text);
          const words = String(files.text || "").trim();
          if (!words) {
            this.journalAdd(
              "message-refused",
              target.threadId,
              `${target.name} was not messaged — the line is only an Attachment: line, and a message needs words`,
            );
            settleLine(line, "refused");
            return;
          }
          // Written to disk BEFORE the turn starts and settled when the send comes back: a restart in between leaves
          // "this line was carried" rather than a message the next boot sends a second time.
          this.noteCarriedLine(key, { kind: "message", who, job, target: target.id });
          return this.say(`[${senderName} → you] ${words}`, {
            // The sender's own name and id ride on the origin beside the card's line, so the chip draws the name the
            // sender writes under rather than a thread's spelling of it — and a renamed assistant keeps the name the
            // message was sent with. `thread` is where it was written, which the chip's tooltip names.
            origin: { kind: "assistant-message", from: who, name: senderName, id: sender?.id || who, thread: sender?.threadId || null, reason: clip(files.text, 300) },
            display: `message from ${senderName}: ${clip(files.text, 160)}`,
            assistantId: target.id,
            // Already split by the gate; `say` runs it once more over both lists before anything is sent.
            attachments: files.keep,
            attachmentDropped: files.dropped,
          })
            .then((j) => {
              if (!j?.id) return;
              this.noteCarriedLine(key, { kind: "message", who, job, target: target.id, outcome: "sent", ref: j.id });
              this.journalAdd("messaged", target.threadId, `${target.name} was sent a message by the Assistant Director (job ${j.id}) — ${clip(m.text, 120)}`);
              // …and the same line on the SENDER's thread: the Director's own log has to show what it sent, or
              // its card reads as prose with no record of the two powers it used. Emitted here because this
              // promise lands after `applyActions`'s own emit, and the page would otherwise wait for an unrelated
              // event to draw the line.
              this.journalAdd("message-sent", job.thread, `MESSAGE ${target.name} | ${clip(m.text, 120)} — sent`);
              this.emit();
              settleLine(line, "applied");
            })
            .catch((err) => {
              // A live thread is a refusal with a next step, not a delivery: say so and leave the line accounted,
              // so the audit does not call a deliberate "not now" a lost action. The record stays too — a re-read
              // of this turn is not a retry, and the Director's next turn writes a new line if it still matters.
              this.noteCarriedLine(key, { kind: "message", who, job, target: target.id, outcome: "refused" });
              this.journalAdd("message-refused", target.threadId, `${target.name} was not messaged — ${reasonOf(err)}`);
              settleLine(line, "refused");
            });
        }, () => settleLine(line, "refused")),
      );
    }
    // ---- TODO lines: the worktree's own list ---------------------------------------------------------------
    // A `TODO IN <tree> | …` line names its own tree and is applied here. A `TODO …` line written UNDER a SPAWN
    // line belongs to the tree that SPAWN starts (that is how a card's acceptance items are seeded: one TODO line
    // per item, under the SPAWN). A TODO line with NEITHER is refused out loud — never guessed onto some tree,
    // because the wrong tree is a list the reader will believe.
    // Every TODO line is CLAIMED first, in the order it was written, so each one ends with an outcome even when
    // the SPAWN it rides is refused: a TODO that reached no tree is a refusal, and it used to be silence.
    const todoLines = actions.todo.map(() => mark("todo"));
    const todoBySpawn = new Map();
    for (let i = 0; i < actions.todo.length; i += 1) {
      const t = actions.todo[i];
      if (t.target) continue; // handled on its own, below
      if (t.spawn === null || t.spawn === undefined) {
        this.journalAdd(
          "todo-skipped",
          job.thread,
          `“${clip(t.raw || t.text || "TODO", 120)}” — a TODO line has to name a worktree: write it under the SPAWN line it belongs to, or name one with \`TODO IN <tree> | …\``,
        );
        settleLine(todoLines[i], "refused");
        continue;
      }
      const idx = Number(t.spawn);
      if (!todoBySpawn.has(idx)) todoBySpawn.set(idx, []);
      todoBySpawn.get(idx).push({ t, line: todoLines[i] });
    }
    // The TODO lines one SPAWN carries. They reach a tree only if the spawn does, so they are settled WITH it:
    // applied when it is, refused when it is, and left unaccounted when it produces no run and says nothing.
    const todosFor = (idx) => {
      const keep = [];
      for (const row of todoBySpawn.get(idx) || []) {
        if (row.t.op === "add" && !row.t.error && String(row.t.text || "").trim()) {
          keep.push(row);
          continue;
        }
        // `TODO DONE 3` under a SPAWN names no tree of its own, so there is no list to resolve the id against.
        // It used to be filtered out silently; that is a refusal and it says so.
        this.journalAdd("todo-skipped", job.thread, `“${clip(row.t.raw || row.t.text || "TODO", 120)}” — only a plain \`TODO <text>\` seeds a tree from the SPAWN above it`);
        settleLine(row.line, "refused");
      }
      return { texts: keep.map((r) => String(r.t.text)), lines: keep.map((r) => r.line) };
    };
    // A TODO line that names a tree itself: resolved by the store (a path, a directory name, a branch, a tag or a
    // thread), and every outcome journalled — applied or refused, with the reason. One result per line, in the
    // order they were written, which is what makes a per-line ledger honest.
    const explicitTodo = actions.todo.map((t, i) => ({ t, line: todoLines[i] })).filter((x) => x.t.target);
    if (explicitTodo.length && this.todos) {
      carried.push(
        this.carry("todo-failed", job.thread, `TODO IN (${explicitTodo.length} line${explicitTodo.length === 1 ? "" : "s"})`, () => {
          const results = this.todos.applyLines({ lines: explicitTodo.map((x) => x.t), by: "assistant", from: "assistant" });
          for (let i = 0; i < explicitTodo.length; i += 1) {
            const r = results[i] || { ok: false, error: "the TODO store returned no result for this line" };
            if (r.ok) {
              this.journalAdd("todo", job.thread, `#${r.item?.id ?? r.id} ${r.op} in ${r.key}: ${clip(r.item?.text || r.text || "", 120)}`);
              settleLine(explicitTodo[i].line, "applied");
            } else {
              // The target AS WRITTEN, not the raw line clipped: a refusal has to say the name the writer used,
              // so the reader can see which tree was meant (row 881).
              const named = r.target ? `TODO IN ${r.target}` : clip(r.raw || r.text || "", 120);
              this.journalAdd("todo-refused", job.thread, `${named} - ${r.error}`);
              settleLine(explicitTodo[i].line, "refused");
            }
          }
          if (results.some((r) => r.ok)) this.todosChanged?.();
        }, () => { for (const x of explicitTodo) settleLine(x.line, "refused"); }),
      );
    } else if (explicitTodo.length) {
      // No store wired: a line that cannot be applied is refused out loud, not dropped.
      for (const x of explicitTodo) {
        this.journalAdd("todo-refused", job.thread, `${clip(x.t.raw || x.t.text || "", 120)} — this panel has no TODO store wired`);
        settleLine(x.line, "refused");
      }
    }
    for (let idx = 0; idx < actions.spawn.length; idx += 1) {
      const sp = actions.spawn[idx];
      const { texts, lines: todoSet } = todosFor(idx);
      // The LENGTH of the line rides every record this SPAWN writes. The reader asked for a dropped line to be
      // identifiable, and "SPAWN agent-worktree-gui" from a 240-character line and from a 2,987-character one are
      // different events: one is a short order, the other is the long brief that vanished.
      const ofLength = Number(sp.lineLength) > 0 ? ` (line ${Number(sp.lineLength)} chars)` : "";
      const what = `${sp.existing ? "SPAWN IN" : "SPAWN"}${sp.ephemeral ? " EPHEMERAL" : ""}${!sp.existing && sp.from ? ` FROM ${sp.from}` : ""} ${clip(sp.target, 80)}${ofLength}`;
      const line = mark("spawn");
      const settleTodos = (outcome) => { for (const l of todoSet) settleLine(l, outcome); };
      // The debt is taken BEFORE the line runs and written to disk at once: every way out of the block below
      // settles it — a card, a job, an explicit skip, a refusal — and the only way it stays owed is a line that
      // produced nothing, which the watchdog escalates two minutes later (see `checkSpawns`). The audit's
      // `settleLine` and this record answer different questions: the audit asks whether the line was CARRIED
      // OUT, the intent asks whether anything EXISTS behind it, and a card at `ask` mode is applied-but-not-started.
      const intentsBefore = new Set(this.spawnIntents.map((x) => x.id));
      const intent = this.noteSpawnIntent(job, sp);
      // A line the panel has seen before is a replay; a line it has just seen is work that has not been cut for
      // yet, even when the row it names is already linked by something else.
      const replayedLine = Boolean(intent && intentsBefore.has(intent.id));
      // A line the panel has already carried out once is not carried out a second time. `noteSpawnIntent` is keyed
      // by turn + target + prompt, so an item it RETURNS rather than creates is the SAME SPAWN line coming round
      // again — which is what a boot does when it re-reads one of the assistant's old turns (the `harvested` mark
      // is capped at 50 turn ids, so the oldest fall out and read as never harvested). The debt's own `outcome` is
      // the record that it was carried: a `landed` one was settled because its work is on main, a `job`/`card`/
      // `failed`/`skipped` one because the line already ran. Measured on the 0.59.0 boot: the pass journalled
      // "replay skipped: already landed" for `065afb5b` at 10:44:58.691, and the same record was carried out again
      // at 10:45:08 (job 6f092a51, a fresh tree cut from df3b95d) — the skip was booked, then simply ignored here.
      const settledBefore = intent ? String(intent.outcome || "") : "";
      // A replay of a SPAWN that already cut its tree: the line was recorded before (an owed debt, or one the
      // watchdog called lost while nobody was looking), but its row already names the worker's thread and worktree
      // — the write that proves a cut happened. Re-linking settles the debt against that run instead of cutting a
      // second tree for a task that is already being worked. This is the replay the task id exists for: without it
      // there is nothing on the line that can tell the panel the work it is about to start is its own earlier cut.
      if (replayedLine && (intent?.taskId || intent?.rowId) && (!settledBefore || settledBefore === "lost")) {
        // The row the line named, in either form: a leading task id or the `ROW <id>` token (queue row 891). Both
        // writes prove a cut happened, and a replay must re-link the same row instead of cutting a second tree.
        const replayedRow = Number(intent.taskId) > 0 ? Number(intent.taskId) : Number(intent.rowId);
        const linked = this.spawnTaskLinked(who, replayedRow, { since: Number(intent.at) || 0 });
        if (linked) {
          this.journalAdd(
            "spawn-replay-relinked",
            linked.thread,
            `${what}: row #${replayedRow} already names ${linked.thread}${linked.task.worktree ? ` in ${linked.task.worktree}` : ""}, so the line was re-linked rather than carried out again - nothing was cut`,
          );
          this.settleSpawnIntent(intent, "job", { jobThread: linked.thread, job: linked.job });
          settleLine(line, "applied");
          settleTodos("applied");
          continue;
        }
      }
      // A line the panel already settled is not carried out again — that is the duplicate this refusal exists to
      // stop. A `lost` debt whose row names a run was answered by the re-link above; a lost one that names nothing
      // stays refused until its work is judged landed.
      if (settledBefore) {
        const why =
          settledBefore === "landed"
            ? `already landed — ${intent.landedWhy || "its work is already on main"}`
            : `it was already carried out once (${settledBefore})`;
        this.journalAdd(
          "spawn-replay-refused",
          null,
          `${what}: ${why}, so this line was not carried out again${intent.jobThread ? ` (it went to ${intent.jobThread})` : ""} — write a new SPAWN line if the work still needs doing`,
        );
        settleLine(line, "refused");
        settleTodos("refused");
        continue;
      }
      // The row this line names is checked BEFORE a card exists and before a tree is cut. A missing, finished or
      // foreign id is refused out loud and nothing starts; the debt is settled as `skipped` rather than left owed,
      // or the watchdog would report the refusal two minutes later as a line that produced nothing.
      // The row this line LINKS: the leading task id, or the `ROW <id>` token when the cut must stay keyless. The
      // check, the card and the cut all name this one value, so the harvest and the press cannot disagree.
      const rowTokenId = Number(sp?.rowId) > 0 ? Number(sp.rowId) : null;
      const named = Number(sp?.taskId) > 0 ? Number(sp.taskId) : rowTokenId;
      if (named) {
        // A SPAWN IN the same tree a card still stands on is the DISRUPTION shape: the row's own run is resolved DEAD
        // by the CUT (an async runs-API read this synchronous harvest cannot make), so the row check must not refuse
        // it a beat before the tree check can allow it.
        //
        // THE HARVEST ASKS THE SAME QUESTION NOW (queue row 1052). It is async, and `deadRunIdsFor` answers from every
        // place the row check reads - the row's own run, the cut's `queueRow` stamp, a thread it has carried and a
        // SPAWN line naming it - so a row whose only run the runs API has ended is not refused here by a card that
        // still reads `running`. A run the API calls live is refused with the same sentence as before.
        const rowAssistant = String((rowTokenId ? sp?.rowAssistant : sp?.taskAssistant) ?? "").trim() || null;
        const rec = this.assistantRef(who);
        const deadRunIds = rec ? await this.deadRunIdsFor(rec, named) : null;
        const refusal = this.spawnTaskCheck(who, named, {
          tree: sp?.existing ? String(sp.target || "").trim() || null : null,
          deferSameTree: Boolean(sp?.existing),
          rowToken: Boolean(rowTokenId),
          rowAssistant,
          deadRunIds,
        });
        if (refusal && refusal.allowed !== true) {
          this.journalAdd("spawn-refused", null, `${what}: ${sentenceOf(refusal)} - nothing was cut`);
          // THE CARD. A refusal the reader cannot see is the absence row 419 is about: the row stays queued, no
          // thread appears and nothing says why. The reason and the remedy are the card's own evidence.
          await this.raiseSpawnRefusalCard({
            what,
            target: sp?.target,
            taskId: named,
            reason: refusal.reason,
            remedy: refusal.remedy,
            code: refusal.code,
            line: sp?.prompt,
            rawLine: String(sp?.raw || ""),
            turnId: job?.id || null,
            who,
          });
          this.settleSpawnIntent(intent, "skipped");
          settleLine(line, "refused");
          settleTodos("refused");
          continue;
        }
      }
      // THE KIND IS STATED, NOT DERIVED (reader decision 2026-12-01, item 7): a cutting SPAWN with no KIND, or with a
      // word that is not one of the three, is refused HERE - before the row is started and before anything is cut - so
      // the refusal reaches the reader as its own card instead of a failed run. A SPAWN IN may state the word; it
      // cannot change the standing tree's kind, so the word is not required there.
      const saidKind = String(sp?.kind ?? "").trim();
      const knownKind = kindFromAnswer(saidKind);
      if (sp?.existing !== true && (!saidKind || !knownKind)) {
        const refusal = !saidKind ? kindMissingRefusal() : kindUnknownRefusal(saidKind);
        this.journalAdd("spawn-refused", null, `${what}: ${refusal.message} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: sp?.target,
          taskId: named,
          reason: refusal.message,
          remedy: refusal.remedy,
          code: refusal.code,
          line: sp?.prompt,
          rawLine: String(sp?.raw || ""),
          turnId: job?.id || null,
          who,
        });
        this.settleSpawnIntent(intent, "skipped");
        settleLine(line, "refused");
        settleTodos("refused");
        continue;
      }
      // THE BUDGET A LINE STATES IS A NUMBER, OR THE LINE IS REFUSED BY NAME (queue row 915). Checked here, beside
      // KIND and for the same reason: a bad number is refused before a row is started or a tree cut, as its own card,
      // quoting the word the line wrote. A line that names none says nothing, and the row's budget (or the panel's
      // default) decides at the cut.
      if (String(sp?.budgetError || "").trim()) {
        const reason = String(sp.budgetError).trim();
        this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: sp?.target,
          taskId: named,
          reason,
          remedy: "write `BUDGET <seconds>` with a positive whole number, or drop the token and the row's budget or the panel default applies",
          code: "budget-not-positive",
          line: sp?.prompt,
          rawLine: String(sp?.raw || ""),
          turnId: job?.id || null,
          who,
        });
        this.settleSpawnIntent(intent, "skipped");
        settleLine(line, "refused");
        settleTodos("refused");
        continue;
      }
      // What this line hands the worker it starts: the turn's attachments, verified against the panel's own
      // attachments directory, plus the prompt with any Attachment: line the assistant wrote itself taken out
      // (see `spawnInheritance`). A turn that carried nothing comes back with the prompt unchanged and an empty
      // block, so the child's request is the one it always was.
      const inherit = this.spawnInheritance(job, sp);
      const spec = {
        ...spawnSpecFromAction(sp),
        // THE AUTHOR'S OWN LINE, for the refusal record and the card's rewritten remedy (queue row 1051). It never
        // reaches the cut: `spawnSpecFromAction` is the mapping the cut reads, and this is the harvest's own note.
        rawLine: String(sp?.raw || ""),
        prompt: inherit.prompt,
        attachments: inherit.keep,
        attachmentDropped: inherit.dropped,
      };
      carried.push(
        this.carry("spawn-failed", null, `${what}: ${clip(sp.prompt, 80)}`, () => {
          // The spawn switch is the only gate now: the whitelists are gone, so a SPAWN line is judged by
          // `spawn: off` / `ask` / `auto` and nothing else. A card the reader presses is still re-checked below.
          if (turnSettings.spawn === "off") {
            this.journalAdd("spawn-skipped", null, `creating worktrees is switched off: ${clip(sp.prompt, 120)}`);
            this.settleSpawnIntent(intent, "skipped");
            settleLine(line, "refused");
            settleTodos("refused");
            return;
          }
          if (turnSettings.spawn === "ask") {
            const card = this.addSpawnAlert({ ...spec, todos: texts }, { turn: { id: job.id, thread: job.thread }, assistantId: who });
            this.settleSpawnIntent(intent, "card", { alertId: card?.id || null });
            settleLine(line, "applied");
            settleTodos("applied");
            return;
          }
          // A SPAWN that comes back with no run is the case this audit exists for: a worktree was asked for and
          // nothing exists. The line stays unaccounted and the audit names it, rather than reading "no exception"
          // as "started" — and the intent stays owed, so the spawn watchdog names it too.
          // `turn` is the SENDING turn: the assistant turn whose reply wrote this SPAWN line. It rides the run's
          // origin, which is what lets a digest row name the turn that sent the work (the row's `send` pointer) and
          // the read tool answer with that turn's final message rather than the newest one on the thread.
          return this.startSpawn({ ...spec, todos: texts, turn: { id: job.id, thread: job.thread } }, { source: "assistant", assistantId: who }).then((j) => {
            // THE CUT ASKED: the row is parked on the permission card (lib/turnover-ask.js), so the line WAS carried out
            // - the work is held, not lost - and `parked` is a settled outcome a replay does not ask a second card for.
            // THE TREE THE QUESTION IS ABOUT rides the debt: a `SPAWN FROM` line's turnover question names the
            // directory its answer will cut (`jobs.makeWorktree` puts it on the record and on `err.asked`), so the
            // debt records it while the question is still pending. Without that, the debt was treeless until a job
            // existed - and a boot pass during the park settled it "landed" with "it names no tree at all".
            if (j?.asked) {
              const askedTree = String(j?.turnover?.tree || "").trim() || null;
              const askedBranch = String(j?.turnover?.branch || "").trim() || null;
              this.settleSpawnIntent(intent, "parked", askedTree ? { tree: askedTree, branch: askedBranch } : {});
              // At once, for the same reason the debt itself is: the answer may come from a different process.
              if (askedTree) this.writeNow();
              settleLine(line, "applied");
              settleTodos("applied");
              return;
            }
            // A spawner that came back with NO run and NO card is the shape that used to leave nothing at all when
            // the audit was off: the line settled as if it had run and no job existed.
            //
            // A SPAWN IN THAT STARTS NOTHING IS ANSWERED IN WORDS (queue rows 1101 and 1203). The tree stands, so
            // there is no cut to fail: the only useful sentence names the thread the tree carries and the run on it,
            // which is where the work actually lives. `spawnInHold` composes it once for this journal line and for the
            // command audit's own answer, so the two cannot describe one tree two ways. It says REFUSED only for a live
            // run; a tree whose last run ended takes a re-issue, and its sentence says to write the line again. A line
            // with no tree to name (a fresh cut) keeps the old record: the panel did not refuse it, it tried and got
            // nothing back.
            if (!j?.id) {
              const hold = sp?.existing === true ? spawnInHold(sp.target, typeof this.jobs?.list === "function" ? this.jobs.list() || [] : [], { exceptTurn: job?.id || null }) : null;
              const noRun = "the spawner returned no run and no card, so nothing was started - the line is left unaccounted rather than counted as carried out";
              // A LIVE RUN IS A REFUSAL; A TREE WHOSE LAST RUN ENDED IS NOT (queue row 1203). The dead tree is the one
              // the re-issue rule exists for, so the journal and the wake say the line started nothing and name the
              // remedy that works (write it again, and the new agent reads what is already there). Only a live run, the
              // one hazard of two runs editing the same files, is written as a refusal.
              if (hold?.refused) {
                this.journalAdd("spawn-refused", null, `${what}: ${hold.sentence}`);
              } else {
                this.journalAdd("spawn-no-run", null, `${what}: ${hold ? hold.sentence : noRun}`);
              }
              // THE START DID NOT HAPPEN, SO THE AUTHOR HEARS IT (queue row 1100). This is the measured half: the line
              // PARSED, it named a row, and the run the row was owed was never made - on the live panel the journal
              // said "1 parsed, 0 unparsed" and /api/jobs held no run for the tree, and nothing woke the author to say
              // so. The reason is the store's own sentence (`spawnInHold` when the tree carries a run, the no-run
              // record otherwise), and it is the same sentence the journal above holds; the row is the one the line
              // named, or "no row" in the wake when it named none.
              this.wakeDroppedSpawn({
                rawLine: String(sp?.raw || ""),
                reason: hold ? hold.sentence : noRun,
                remedy: hold?.refused
                  ? "steer that run, or wait for it to end and write the SPAWN IN again: a tree whose last run ended takes a new run"
                  : hold
                    ? "write the SPAWN IN again: the tree is not closed, so nothing is cut, and the new agent reads the work already there before it overwrites anything"
                    : "write the line again, or check the tree it named: the panel returned no run and no card for it, so nothing was started",
                rowId: named,
                form: sp?.existing ? "SPAWN IN" : "SPAWN",
                code: hold?.refused ? "spawn-in-held" : "spawn-no-run",
                turnId: job?.id || null,
                who,
              });
              this.settleSpawnIntent(intent, "failed");
              return;
            }
            this.settleSpawnIntent(intent, "job", { jobThread: j?.thread || null, job: j });
            settleLine(line, "applied");
            settleTodos("applied");
          });
        }, () => { this.settleSpawnIntent(intent, "failed"); settleLine(line, "refused"); settleTodos("refused"); }),
      );
    }
    // RESTART is the one action that acts on this panel's own process: it is QUEUED here and never
    // run inside this turn, because this turn is a run in the gateway a restart would kill. A refusal
    // (no provider key, or one already queued) is written to the journal, not raised.
    //
    // It is also the one action that carried NO key, and that is the defect this loop exists to close. A boot
    // re-emits every stored turn while `harvested` is a 50-entry window, so every other line is made idempotent
    // by `carryKeyFor` — QUEUE, MESSAGE, TO and SPAWN all ask their key before acting. RESTART did not, so a
    // stored turn holding `RESTART panel force` re-queued that bounce on EVERY boot: the panel killed itself,
    // the replacement re-read the same turn, queued the same forced restart, and killed itself again. Measured
    // 2026-12-06 21:26-21:33Z — a restart every ~12 s, each one waking the assistant, until the board was
    // unreachable behind it. The key is written BEFORE the queue for the reason a MESSAGE's is: a restart is
    // exactly the crash this line schedules, so a process lost between the two must leave the line carried
    // rather than re-sendable.
    for (let ri = 0; ri < actions.restart.length; ri += 1) {
      const rs = actions.restart[ri];
      const line = mark("restart");
      const carryKey = this.carryKeyFor(job, "restart", ri);
      if (carryKey && this.carriedLine(carryKey)) {
        this.journalAdd("restart-replayed", job.thread, `RESTART ${rs.target} was already carried out for this turn — not queued again`);
        settleLine(line, "applied");
        continue;
      }
      if (director) {
        this.journalAdd("restart-refused", job.thread, `the Assistant Director does not restart the ${rs.target || "panel"}: a restart kills live turns, including the one reading this reply`);
        settleLine(line, "refused");
        continue;
      }
      if (typeof this.onRestart !== "function") {
        this.journalAdd("restart-skipped", job.thread, `this panel has no restart action wired: RESTART ${rs.target}`);
        settleLine(line, "refused");
        continue;
      }
      try {
        // No `waitFor`: the assistant's own thread never goes quiet (its sweeps are jobs on it), so naming it held
        // the entry in `waiting` for the life of the panel. The turn end is the boundary - this harvest runs after
        // the reply is read - and the entry starts from there. `force` is the parser's own word, never read out of
        // the reason: a forced entry queues through the same path and waits the same way, and the controller refuses
        // it by name when it carries no reason.
        if (carryKey) this.noteCarriedLine(carryKey, { kind: "restart", who, job, outcome: null });
        const rec = this.onRestart({ target: rs.target, reason: rs.reason, requestedBy: "assistant", force: rs.force === true });
        this.journalAdd("restart-queued", job.thread, `${rs.target} restart queued${rs.force === true ? " FORCED" : ""} (${rec.id}) - it runs once this turn has ended${rs.reason ? `: ${clip(rs.reason, 120)}` : ""}`);
        if (carryKey) this.noteCarriedLine(carryKey, { kind: "restart", who, job, outcome: "filed", ref: rec.id });
        settleLine(line, "applied");
      } catch (e) {
        this.journalAdd("restart-refused", job.thread, `RESTART ${rs.target} refused: ${String((e && e.message) || e)}`);
        settleLine(line, "refused");
      }
    }
    this.persist();
    this.emit();
    // One promise for the whole turn, so a caller can wait for the replies and spawns it started. Nothing here
    // can reject: every action reports its own failure as a journal line, which is the only reason the harvest
    // is safe to run from the job event stream.
    const all = Promise.allSettled(carried);
    // The reconciliation waits for the async half: a TO sent or a SPAWN started settles after the loop, and a
    // count taken now would call every one of them unactioned.
    return all.then((results) => {
      if (audit) {
        try {
          this.settleAudit(audit);
        } catch (err) {
          this.journalAdd("command-audit-failed", job.thread, `turn ${job.id}: the command audit could not reconcile this turn - ${reasonOf(err)}`);
        }
      }
      // THE READ-BACK RECONCILIATION, after every action has settled. It reads the stores, not the outcomes the
      // carrying code reported: that is what catches a route that answered ok and dropped the change.
      try {
        this.reconcileCommandAudit(job);
      } catch (err) {
        this.journalAdd("command-audit-failed", job.thread, `turn ${job.id}: the command audit store could not reconcile this turn - ${reasonOf(err)}`);
      }
      return results;
    });
  }

  // One written action, carried out on its own. What one line does is never another line's business: a SPAWN
  // that cannot start, a TO whose thread lookup throws and a WATCH that names nothing are three independent
  // outcomes, and the lines that can still be carried out are. A sync throw, a rejected promise and a refusal
  // all come back as one journal line naming the line and the reason, and the next action runs either way —
  // an injected handler that throws (the spawner, the project registry, the job store) used to abort the rest
  // of the harvest with nothing written down at all.
  carry(failKind, thread, what, fn, onFail = null) {
    const failed = (err) => {
      // A refusal the panel already wrote to the journal — a SPAWN refused at the cut because the row or the tree
      // already holds a live run — is not written a second time as a generic failure. One refusal is one line, and
      // the specific line is the one that names the holding thread.
      if (!err?.journalled) this.journalAdd(failKind, thread, `${what} — ${reasonOf(err)}`);
      // The caller's own bookkeeping (a SPAWN line's debt, settled as `failed`) runs AFTER the journal line, so
      // a throw in it can never swallow the reason the line did not happen.
      try {
        onFail?.(err);
      } catch {
        /* the journal line above is the record; a failed settle is not a second failure */
      }
    };
    try {
      const out = fn();
      if (out && typeof out.then === "function") return out.catch(failed);
      return out;
    } catch (err) {
      failed(err);
      return null;
    }
  }

  // One TO line, carried out at most once, with its thread CLAIMED before anything is sent.
  //
  // Two refusals live here, and they answer the two ways one thread could get two runs:
  //   - the KEY (`<turn>|to|<index>`) is the durable one. A boot re-emits every stored turn, `harvested` starts
  //     empty, and the earlier delivery's job has ENDED by then, so `busyFor` answers "free". Without the key the
  //     05:26:25Z boot re-delivered the 03:50 TO and the 03:55 landing TO and started two runs; the replayed landing
  //     would have re-landed PR #806, merged at 03:55:40Z.
  //   - the CLAIM is the live one. `busyFor` reads the job store, and `jobs.create` does not put the run there until
  //     it has awaited a session read and a gateway probe, so two TOs released together both read "free" and both
  //     start. The claim is taken synchronously, before the store is asked anything, and held until the send
  //     settles, so the second TO is refused by name.
  //
  // The ledger record is written BEFORE the send, as MESSAGE's is: a crash in between leaves "this line was carried"
  // rather than an instruction the next boot delivers a second time.
  //
  // THE SEAT THAT DELIVERED IT (queue row 1171). A TO line starts a turn on another thread, and the sender's own
  // words are the request: the card drew them as prose ("From Assistant #2, on the reader's ask: ...") with no chip,
  // because the delivered turn carried no origin at all. This door is the only place that knows who sent it, so it
  // stamps the record here and the head draws the seat from it (public/turns.js `turnSource`, kind `assistant-to`).
  // The BODY is untouched: the opener is the sender's prose, not a panel prefix, and a renderer that stripped it
  // would be rewriting somebody's message. `name` rides beside the id the way an `assistant-message` origin's does,
  // so a renamed seat keeps the name it wrote under.
  toOrigin(who) {
    const sender = this.assistantRecord(who);
    const id = String(sender?.id || who || "").trim();
    if (!id) return null;
    return {
      kind: "assistant-to",
      from: id,
      name: String(sender?.name || id),
      id,
      thread: sender?.threadId ? String(sender.threadId) : null,
    };
  }

  async deliverTo({ to, job = null, key = null, who = null, line = null, autonomy = null }) {
    const thread = String(to?.thread || "");
    const before = this.carriedLine(key);
    if (before) {
      this.journalAdd(
        "to-replay-refused",
        thread,
        `TO ${thread}: the line turn ${before.turnId || job?.id || "(unknown)"} wrote was already carried out once ` +
          `(${before.at || "an earlier delivery"}${before.ref ? `, job ${before.ref}` : ""}), so it was not delivered ` +
          `again - a re-read of a stored turn is not a retry; write a new TO line if the thread still needs it`,
      );
      settleLine(line, "refused");
      return null;
    }
    const first = this.jobs.firstOfThread(thread);
    const holder = this.toSends.get(thread);
    if (holder) {
      this.journalAdd(
        "to-skipped",
        thread,
        `${thread} is already being handed a TO by turn ${holder.turn || "(unknown)"} (since ${holder.at}) - one run ` +
          `per thread, so nothing was sent: "${clip(to.text, 140)}"`,
      );
      settleLine(line, "refused");
      return null;
    }
    const claim = { turn: job?.id || null, at: nowIso() };
    this.toSends.set(thread, claim);
    try {
      // AN ASSISTANT'S OWN THREAD IS NOT A WORKER THREAD (queue row 1161). The worker door below refuses it:
      // `answerThread` resolves a reply TREE, and an assistant's cwd is not a tree of its own, so a measured TO to
      // panel-assistant-3 started nothing and the loss was said only in the next board tail. The assistant door is
      // `say`, the same one POST /api/assistant/say takes, so the turn starts with that assistant's preamble, board
      // digest and scratchpad. It is delivered at every autonomy: the draft's Send button posts through
      // `answerThread`, which is exactly the door that cannot carry any of the three.
      // The branch sits BEFORE the `firstOfThread` check: an assistant that has never turned has no job on its
      // thread, and `say` is the door that can start that first turn.
      const assistantThread = this.isAssistantThread(thread);
      const assistantId = assistantThread ? this.assistantIdForThread(thread) : null;
      if (assistantThread && !assistantId) {
        this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "refused" });
        this.journalAdd(
          "to-refused",
          thread,
          `TO ${thread}: that thread is an assistant's own but no assistant record names it - nothing was sent`,
        );
        settleLine(line, "refused");
        return null;
      }
      const origin = this.toOrigin(who);
      if (assistantId) {
        // The claim above still makes two TOs released together one delivery; `say` takes its own admission before
        // its first await, so a turn already in flight on that thread is refused there by name.
        this.noteCarriedLine(key, { kind: "to", who, job, target: thread });
        try {
          const j = await this.say(to.text, { assistantId, origin });
          // A send that resolves without a job did not start the turn: the line stays unaccounted so the audit names
          // it, exactly as the worker branch below does.
          if (!j?.id) return null;
          this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "sent", ref: j.id });
          settleLine(line, "applied");
          this.journalAdd("sent", thread, `the assistant's own turn started (job ${j.id})`);
          return j;
        } catch (err) {
          if (err?.code !== "thread_busy") throw err;
          this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "refused" });
          this.journalAdd(
            "to-skipped",
            thread,
            `${thread} already has a turn - nothing was sent (${reasonOf(err)}): "${clip(to.text, 140)}"`,
          );
          settleLine(line, "refused");
          return null;
        }
      }
      if (!first) {
        this.journalAdd("draft-skipped", thread, "no such thread on the board");
        settleLine(line, "refused");
        return null;
      }
      // ONE RUN PER THREAD, one worker per tree. Checked before EITHER branch: a draft the reader can send is the
      // same loaded gun one press later, and the damage this prevents is two agents editing one tree. Nothing is
      // written and the journal says why, so the reader sees the TO was refused rather than lost.
      const busy = this.jobs.busyFor(thread);
      if (busy.held) {
        // A refusal the journal already carries is ACCOUNTED FOR, and the ledger records that this line was decided
        // against: a re-read of the turn after a restart must not turn a held TO into a later delivery.
        this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "refused" });
        this.journalAdd(
          "to-skipped",
          thread,
          `${busy.where === "thread" ? "that thread" : "that worktree"} already has a live run (${busy.by
            .map((b) => `${b.id} ${b.thread} ${b.status}`)
            .join(", ")}) - nothing was sent, and nothing should be until it ends: "${clip(to.text, 140)}"`,
        );
        settleLine(line, "refused");
        return null;
      }
      const auto = autonomy === "auto" || autonomy === "auto-safe";
      if (!auto) {
        this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "drafted" });
        this.alerts.push({
          id: randomUUID().slice(0, 8),
          key: `draft|${thread}|${to.text.slice(0, 50)}`,
          rule: "question",
          severity: "info",
          thread,
          turnId: null,
          title: "the assistant drafted a reply",
          detail: `to ${this.nameFor(thread)}: "${clip(to.text, 200)}"`,
          evidence: [{ label: "draft", value: clip(to.text, 300) }],
          at: nowIso(),
          status: "open",
          level: "alert",
          // Fired by THIS turn, so the draft card belongs to the assistant that wrote it, #1 included.
          assistantId: who,
          draft: { thread, text: to.text, confidence: "assistant", source: "assistant" },
        });
        this.journalAdd("draft", thread, clip(to.text, 160));
        // A draft the reader can send IS the outcome of a TO at `draft` autonomy: the panel did its part.
        settleLine(line, "applied");
        return null;
      }
      this.noteCarriedLine(key, { kind: "to", who, job, target: thread });
      let j = null;
      try {
        j = await this.answerThread(thread, to.text, { source: "assistant", autonomy, origin });
      } catch (err) {
        // A reply into a released tree is refused by NAME where it is decided (answerThread), so the journal already
        // carries the tree and the checkout it would have run in. Swallowing it here keeps that one refusal one line
        // and still accounts the line, so the audit does not call a deliberate refusal a lost action.
        if (err?.code !== "tree_released") throw err;
        this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "refused" });
        settleLine(line, "refused");
        return null;
      }
      // A send that resolves without a job did not reach the worker: the line stays unaccounted so the audit names
      // it, instead of being called applied because the promise came back.
      if (!j?.id) return null;
      this.noteCarriedLine(key, { kind: "to", who, job, target: thread, outcome: "sent", ref: j.id });
      settleLine(line, "applied");
      this.journalAdd("sent", thread, `assistant replied (job ${j.id})`);
      return j;
    } finally {
      if (this.toSends.get(thread) === claim) this.toSends.delete(thread);
    }
  }

  // ---- the per-turn command audit ----------------------------------------------------------
  //
  // What the assistant WROTE against what the panel DID. Seven of the eight kinds already journal their refusals
  // line by line (a busy TO, a TODO id that does not exist, a WATCH with no such thread, a RESTART with no key), so
  // this is not a second vocabulary and not a second set of checks: it reconciles the two counts and names the
  // turn where the second one is short. `../assistant/audit.js` holds the ledger and the comparison.
  //
  // Two holes are all it takes to make the counts disagree, and both are shared by every kind:
  //   - a line that begins with a known prefix and misses its regex is dropped with no journal line at all, so
  //     the ledger records it as unparsed and writes `command-unparsed` for it;
  //   - `harvest` only runs when a turn ENDS, so a restart mid-turn carried out nothing and said nothing. The
  //     parsed side is read from the turn's own lines, which outlive this process in the job store.
  //
  // `settings.commandAudit` decides what happens with a disagreement: off reads nothing at all, report raises the
  // red card and writes the journal line the digest reads, enforce also replays the unaccounted lines once.

  // One switch for the whole panel: `commandAudit` is a WATCHDOG knob (see SETTINGS_SCOPE in
  // ./assistant/config.js), so the mode that decides whether a turn is reconciled is the panel's own, whichever
  // assistant's thread the turn ran on. Resolved per THREAD it answered "off" for every assistant but #1, whose
  // profile never carries the knob, so a killed #2 turn was skipped even once the sweep found it.
  auditMode() {
    const mode = String(this.settings.commandAudit || "off");
    return COMMAND_AUDIT_MODES.includes(mode) ? mode : "off";
  }

  findAudit(turnId) {
    if (!turnId) return null;
    return this.commandAudits.find((a) => a.turn === String(turnId)) || null;
  }

  // Open — or hand back — the ledger for one turn. Reading the turn's own lines rather than the reply in hand is
  // what makes this work for a turn THIS process never saw end: after a restart the lines are still in the job
  // store, and the parsed side is what the next pass compares against.
  openAudit(job, answer = turnProse(job?.lines)) {
    if (this.auditMode() === "off" || !job?.id) return null;
    const turn = String(job.id);
    const existing = this.findAudit(turn);
    if (existing) return existing;
    const entries = scanCommands(answer);
    if (!entries.length) return null;
    const audit = newAudit(job, entries);
    this.commandAudits.push(audit);
    if (this.commandAudits.length > COMMAND_AUDIT_CAP) this.commandAudits.splice(0, this.commandAudits.length - COMMAND_AUDIT_CAP);
    // A line the grammar could not read is the one shape that used to vanish entirely. Say it as its own journal
    // line — the turn, the kind and the line — so it is captured rather than skipped.
    for (const e of entries) {
      if (e.parsed) continue;
      this.journalAdd(
        "command-unparsed",
        job.thread || null,
        `turn ${turn}: ${e.kind} did not match its grammar, so nothing was done with it — “${clip(e.line, 140)}”`,
      );
    }
    this.persist();
    return audit;
  }

  // The reconciliation. Called when a harvest's actions have all settled, and by every sentry pass — which is how
  // a turn nothing ever harvested (a restart mid-turn) is looked at at all.
  settleAudit(audit) {
    if (!audit) return [];
    // The audit is the panel's one switch (SETTINGS_SCOPE puts `commandAudit` in the watchdog half), so every
    // assistant's turn is reconciled at the same mode. The THREAD below still decides whose card this is and whose
    // settings the replayed lines run under; it never decides whether the reconciliation happens.
    const mode = this.auditMode();
    if (mode === "off") return [];
    const found = auditGaps(audit);
    if (!found.length) {
      // A gap that got closed (an enforce replay that landed) takes its card with it: a red card about work that
      // is now done is a warning nobody can act on, and the reader learns to ignore the colour.
      const open = this.alerts.filter((a) => a.status === "open" && a.rule === "unactioned" && a.turnId === audit.turn);
      for (const card of open) {
        card.status = "done";
        card.closedAt = nowIso();
        this.journalAdd("command-settled", audit.thread || null, `turn ${audit.turn}: ${card.kind || "the gap"} is accounted for now — the card is closed`);
      }
      if (open.length) {
        this.persist();
        this.emit();
      }
      return [];
    }
    const raised = [];
    for (const gap of found) raised.push(this.reportCommandGap(audit, gap));
    // Enforce: the lines nothing accounts for are carried out once, on the NEXT pass — never inside this one,
    // which may still have its own actions in flight.
    if (mode === "enforce" && !audit.replayedAt) audit.replay = { at: nowIso() };
    this.persist();
    this.emit();
    return raised;
  }

  // The red card, and the journal line the digest reads back. One card per turn and kind, so a second pass or a
  // second process cannot stack another; it is rewritten in place when the counts move (enforce replaying a line
  // of it, say) rather than duplicated.
  reportCommandGap(audit, gap) {
    const key = `unactioned|${audit.turn}|${gap.kind}`;
    const shown = gap.lines.slice(0, 2).map((l) => `“${clip(l, 120)}”`).join(" · ");
    const detail = `turn ${audit.turn}: ${gap.missing} of ${gap.parsed} ${gap.kind} line${gap.parsed === 1 ? "" : "s"} were read and never carried out — ${shown}`;
    const evidence = [
      { label: "turn", value: audit.turn },
      { label: "kind", value: gap.kind },
      { label: "missing", value: `${gap.missing} of ${gap.parsed}` },
      { label: "lines", value: gap.lines.join(" · ") },
    ];
    let card = this.alerts.find((a) => a.key === key && a.status === "open");
    if (!card) {
      card = {
        id: randomUUID().slice(0, 8),
        key,
        rule: "unactioned",
        severity: "bad",
        thread: audit.thread || null,
        turnId: audit.turn,
        kind: gap.kind,
        title: `turn ${audit.turn} · ${gap.kind}: ${gap.missing} command line${gap.missing === 1 ? "" : "s"} never carried out`,
        detail,
        evidence,
        at: nowIso(),
        status: "open",
        level: "alert",
        // The turn this ledger reconciles decides the owner: an assistant's own turn is its alert, #1 included.
        assistantId: this.assistantIdForThread(audit.thread) || PRIMARY_ASSISTANT,
      };
      this.alerts.push(card);
      if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    } else {
      card.detail = detail;
      card.evidence = evidence;
      card.title = `turn ${audit.turn} · ${gap.kind}: ${gap.missing} command line${gap.missing === 1 ? "" : "s"} never carried out`;
    }
    // Once per count, not once per pass: a SPAWN that keeps returning no run must not write the same line every
    // five seconds, and the card above already carries the current number.
    const said = Number(audit.reported?.[gap.kind] || 0);
    if (said !== gap.missing) {
      audit.reported = { ...(audit.reported || {}), [gap.kind]: gap.missing };
      this.journalAdd(
        "command-unactioned",
        audit.thread || null,
        `${gap.kind} — ${gap.missing} of ${gap.parsed} line${gap.parsed === 1 ? "" : "s"} in turn ${audit.turn} were never carried out: ${shown}`,
      );
    }
    audit.reportedAt = nowIso();
    return card;
  }

  // Every sentry pass: a turn of ANY assistant's own that this process never harvested still has its lines in the
  // job store, so its ledger can be opened and reconciled here. That is the restart-mid-turn path: `harvest` only
  // ever runs when a turn ends, and a turn the panel restarted never ended. The filter is the assistant thread
  // SET, not `ASSISTANT_THREAD`: a turn a restart cut in half on #2's thread is #2's turn, and reading only #1's
  // skipped it, and the QUEUE line it had written, for every assistant the panel ever created. The set includes
  // the threads a hard restart left behind, because those are still that assistant's turns.
  async checkCommandAudit(list = this.jobs.list(), now = Date.now()) {
    // The store's pending entries are reconciled regardless of the `commandAudit` setting: this audit is always on,
    // and a process that died between the journal and the effect leaves a pending line the next process must judge.
    try {
      this.reconcilePendingCommandAudit(now);
    } catch (err) {
      this.journalAdd("command-audit-failed", null, `the command audit store could not reconcile pending lines - ${reasonOf(err)}`);
    }
    if (this.auditMode() === "off") return [];
    const threads = new Set(this.assistantThreads());
    const out = [];
    for (const job of list || []) {
      if (!job?.id || isLive(job) || !threads.has(String(job.thread || ""))) continue;
      let audit = this.findAudit(job.id);
      if (!audit) {
        // A turn this process already harvested has no ledger only when the audit was off (or did not exist) when
        // it ran; its zero applied count is history, not a hole.
        if (this.harvested.has(job.id)) continue;
        const ended = endedAtMs(job);
        if (!ended || now - ended > COMMAND_AUDIT_WINDOW_MS) continue;
        audit = this.openAudit(job, turnProse(job.lines));
        if (!audit) continue;
      }
      if (audit.replay && !audit.replayedAt) {
        const replayed = await this.replayAudit(audit);
        if (replayed) out.push(replayed);
        continue;
      }
      // The same route `harvest` takes, so the enforce arm and the card are one decision in one place.
      out.push(...this.settleAudit(audit));
    }
    this.writeNow();
    return out.filter(Boolean);
  }

  // `commandAudit: enforce` — carry the lines nothing accounts for a second time, ONCE. Only those lines: an
  // action that already ran is never re-run, or enforce would send every TO on the turn twice.
  async replayAudit(audit) {
    audit.replay = null;
    audit.replayedAt = nowIso();
    const missing = (audit.lines || []).filter((l) => l.parsed && l.outcome !== "applied" && l.outcome !== "refused");
    if (!missing.length) {
      this.persist();
      return null;
    }
    for (const l of missing) l.outcome = null;
    const text = missing.map((l) => l.line).join("\n");
    this.journalAdd(
      "command-replay",
      audit.thread || null,
      `turn ${audit.turn}: replaying ${missing.length} command line${missing.length === 1 ? "" : "s"} the panel never carried out`,
    );
    const job = { id: audit.turn, thread: audit.thread || ASSISTANT_THREAD, lines: [] };
    return this.applyActions(job, parseActions(text), audit);
  }
}
