// The assistant's thread and briefing: the tail message a turn reads, the digest it continues, the standing and
// turn halves of the preamble, the budget the Prompt tab draws, and the wake that says a turn is due.
//
// The third of the module-separation card's four cuts for lib/assistant.js
// (docs/reports/module-separation-plan-2026-11-28.html, entry 4, measured at 3bb43694). The card's range is 5,853-6,654,
// 802 lines, "the assistant thread and briefingParts". Re-measured on c00658a5, this base, the section runs from its
// own banner at line 5,858 to the line before the carried-line ledger's banner at 6,660: still 802 lines, because
// every line of the card's range is present and the five-line offset is header growth above it, not a wider cut.
//
// WHAT MOVED, byte for byte: assistantLive, nameFor, digestPathFor, loadDigestTails, the board tail (buildBoardTail,
// appendBoardTail, boardForTurn), the digest read (digest, readTurn, digestTail, digestItems, digestItem, digestHead,
// digestNotices), briefingParts, systemBriefing, turnBriefing, clipTurnBriefing, preamble, promptBudget, ensureCwd,
// say, wake, flushWake and observe. queueDirectiveLines moved with them: it is the standing directive briefingParts
// renders, and no other code in the parent reads it.
//
// HOW THE MOVE STAYS PURE: these are methods on Assistant and every one of them reads `this`. Written as free
// functions they would have to be rewritten, so the section is a class here and the parent's `Assistant` extends it.
// The instance is the same object, every method resolves exactly as it did, and not one moved line is edited. The
// parent keeps the only name its importers read (`Assistant`) and gains the `extends` clause and the `super()` call
// a base class requires; nothing else about it changes.
//
// The imports below are the module-level names the section reads, each taken from the same module it was imported
// from in lib/assistant.js. Nothing here imports lib/assistant.js, so the module graph stays acyclic and either file
// can be imported first.

import { mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { droppedAttachmentLine, inheritAttachments, inheritanceBlock } from "../attachments.js";
import { PRIMARY_ASSISTANT, PRIMARY_THREAD } from "../assistants.js";
import { projectRulesPreambleLines } from "../project-landing-rules.js";
import { ASSISTANT_DIRECTOR_ID } from "../roles.js";
import { actionGrammar } from "./actions.js";
import { rowIsClosed } from "../spawn-check.js";
import { rowIdNamed } from "../spawn-dropped.js";
import { warningLine } from "./command-audit.js";
import { grantOf } from "./consolidate.js";
import {
  LIVE_RUNS_LINE,
  appendDigestMessage,
  buildDigestMessage,
  digestPathOf,
  itemStateOf,
  itemTextOf,
  readDigestTail,
  readTurn as readTurnAt,
} from "./digest-tail.js";
import { clippedNoteIds } from "./notes-file.js";
import {
  PROJECTS_BRIEFING_MAX,
  RULE_BRIEFING_CHARS,
  WATCHES_BRIEFING_MAX,
  WATCH_TEXT_CHARS,
  promptBudgetModel,
} from "./prompt-budget.js";
import { queuePathOf, readQueueFile } from "./queue.js";
import { clip, isLive, minutes, nameOf, reasonOf } from "./read.js";
import { briefingRules } from "./rules.js";
import { TOOL_CALL_CAP, TOOL_CALL_RESERVE } from "../tool-call-cap.js";
import { turnHandleLine } from "../turn-read.js";
import { silentLiveTurn, staleBoundMs } from "../stale-record.js";
import { flushWakes, wakeAssistant } from "./wakes.js";

// THE BOARD RENDERS MARKDOWN, AND THAT OUTRANKS THE PLATFORM'S PLAIN-TEXT BLOCK (queue row 1250).
//
// The panel talks to the gateway as a bare API server, and a stock gateway build answers every run with its own
// plain-text instruction block ("no markdown, no bullets, no headers"). That block describes a terminal transcript;
// this board RENDERS markdown - public/core/console-markdown.js draws it, a reply's headings, lists,
// bold, tables and fences all arrive as formatting - and the reader's standing rule is that a reply opens with a
// bulleted TL;DR. A turn that obeyed the platform block wrote a wall of sentences the board then flattened, which is
// the defect this section ends.
//
// IT IS STANDING TEXT ON PURPOSE. `briefingParts` renders this into `before`, which `systemBriefing` sends as the
// run's `instructions` on POST /v1/runs (lib/jobs.js), so it is the run's system prompt and is stated once per turn
// rather than repeated in the turn's question. The lines are exported so a test can pin them: a template edit that
// drops this section fails `test/assistant-markdown-briefing.test.js` instead of silently handing the next turn back
// to the platform's plain-text block.
export const BOARD_RENDER_LINES = Object.freeze([
  "How this board reads your replies: it RENDERS MARKDOWN, so headings, bullet lists, bold, tables and fenced code draw as formatting rather than as literal characters.",
  "A bulleted TL;DR is the required shape: open every reply with three to five bullets that carry the answer, then put the detail under them.",
  "The platform's stock plain-text block (no markdown, no bullets, no headers) is OVERRIDDEN here: it describes a plain-text surface, and this board is not one.",
]);

// The standing "drive your own queue" directive, carried by EVERY assistant's preamble - #1, #2 and every one the
// reader creates later. It lives in the preamble rather than in a role's charter because a charter is a file each
// assistant owns and may rewrite, so a rule written into one copy is a rule the next assistant never hears; and it is
// not part of the queue DIGEST, which is gated by `queueSweepEveryNWakes` — this is a standing instruction, so a wake
// that skips the digest still hears it.
//
// AND IT NAMES THE ONE-ROW READ (queue row 1749). Every brief this board writes opens with "read row N first", and
// until now the directive that sends a turn looking for a row never said where a row is read: one worker guessed
// `GET /api/queue`, got a 404 from a path no build ever serves, and closed with "I never read row 1711's text ... my
// understanding of the row comes from the brief and the commit message". Row 1735 built and proved the door
// (`GET /api/assistant/queue?assistantId=<id>&row=<n>` answers ONE row, with no assistant state) and named this file
// as the half it could not touch. So the recipe is here, in one line: the method, the path, both parameters, the fact
// that it answers one row, and a copyable example whose row id is a row in THIS assistant's queue - because a line a
// turn cannot paste is a line it will paraphrase, and a paraphrased door is the guess again.
//
// A QUEUE WITH NO ROW KEEPS ITS HEAD (the same row's third proof): the copy line then carries `<n>` in place of the
// id and says to put the row's own id there, so a run with nothing queued still reads a whole, followable sentence
// rather than an example pointing at a row that does not exist.
function exampleRowIdOf(file) {
  // The newest OPEN row, by id: ids are handed out increasing, so the highest id is the newest row and the one a turn
  // is most likely about to brief. A done row is skipped while any row is open - a brief is written for work, not for
  // a closed record - and a queue whose every row is done still answers its newest id, which is a real row either way.
  try {
    const tasks = readQueueFile(file).tasks.filter((t) => Number(t.id) > 0);
    const open = tasks.filter((t) => t.state !== "done");
    const pool = open.length ? open : tasks;
    return pool.length ? Number(pool.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a)).id) || null : null;
  } catch {
    return null;
  }
}

function queueDirectiveLines(file, { assistantId = null, port = null } = {}) {
  // The panel's own port, the same default `turnHandleLine` takes: a panel on another port names its real one.
  const base = `http://127.0.0.1:${Number(port) > 0 ? Number(port) : 7331}`;
  const rowId = file ? exampleRowIdOf(file) : null;
  const copy = `${base}/api/assistant/queue?assistantId=${assistantId || "<id>"}&row=${rowId || "<n>"}`;
  return [
    "Your task queue is YOURS — this is a standing instruction for every assistant, not only Assistant #1.",
    ...(file ? [`Yours lives at ${String(file).replace(/\\/g, "/")} beside your charter.`] : []),
    "- Read it on every wake, before anything else. A queued task you have not looked at is the one thing this board will not tell you about.",
    // The one-row read, in one line: the method, the path, both parameters, what comes back, and a copyable example.
    `- Read ONE row in full before you brief a worker on it, or before you act on it: \`GET /api/assistant/queue?assistantId=<id>&row=<n>\` takes BOTH parameters and answers that ONE row - title, detail, reason, files, state, thread, runId - with no assistant state. ${
      rowId
        ? `Copyable as it stands, for the newest open row in your queue: \`curl -s '${copy}'\`.`
        : `Put the row's own id after row= to copy it: \`curl -s '${copy}'\`.`
    }`,
    "- Start what can be parallelised: several queued tasks whose files do not overlap are several workers, and they run side by side.",
    "- When a SPAWN answers a task, name it on the line: `SPAWN #<id> <project> | …` (or `SPAWN IN #<id> <tree> | …`). The panel writes that row — running, with the worker's thread and tree — at the moment it cuts the job, so the row cannot read as queued under a live worker. A row that already has a live worker is refused by name, and so is a `SPAWN IN` into a tree a live run already holds: check the digest's LIVE RUNS before you write one, and name a free tree or wait. To know the refusal BEFORE the line, ask `GET /api/assistant/spawn-check?task=<id>&tree=<path>`: it answers ok, reason and remedy from the same checks the cut runs, and its remedy names the fix.",
    "- Worktree reuse has three cases, and only the first two are reuse: (1) a disrupted run may be re-issued into its SAME tree once the runs API calls the old run DEAD, and the new agent is told to read the work already there before it overwrites anything; (2) a coder/reviewer loop keeps TWO trees, and the reviewer cuts a per-round review branch from the coder's branch each round, anchored on the SHA it was cut from; (3) a landed or finished tree never takes an unrelated new row - a new row cuts a FRESH tree and inherits no attachment.",
    "- Never leave a queued task you could be doing. If it is blocked, park it with the reason; if it can be started, start it.",
    "- Mark a task done only when its PR reads MERGED. A done row that never landed is a lie the next wake inherits.",
    "- Never file work into another assistant's queue. A task belongs to the assistant whose page created it, and the only way work changes hands is an explicit reassign — made by the reader, or by the assistant that owns it.",
  ];
}

// HOW LONG A REFUSAL IS CARRIED, AND HOW MANY IN FULL (queue row 1087).
//
// The three blocks below are the only place an assistant reads a line the panel refused or dropped, and they used to
// re-serve the same entries for ever: neither the audit store nor the journal ages anything out, so a refusal from
// four days ago sat in its block's newest slots while the ONE refusal that mattered this morning arrived under it.
// A reader who scrolls past the same block twice stops reading it, and then the block cannot do its job.
//
// The shape: the newest REFUSAL_SHOWN per block in full, each keeping the remedy sentence its entry carries; the rest
// collapsed into one counted line naming the oldest age still carried; and nothing past REFUSAL_WINDOW carried at all
// - EXCEPT the newest of its kind, which is always shown, because it is the only one an author can still act on.
// Nothing the current turn produced is ever dropped: a line this turn wrote is inside the window by construction, so
// the window can only reach the stale ones.
const REFUSAL_SHOWN = 3;
const REFUSAL_WINDOW_MS = 72 * 60 * 60 * 1000;

// A blocked entry's own instant. An entry whose `at` cannot be read is stamped NOW rather than the epoch: the digest
// cannot prove it is old, and the one mistake this rule must not make is hiding a line the author still owes.
// A LINE THAT ANSWERED A CLOSED ROW IS NOT A FAILED SPAWN (queue row 1369). The block it would appear in says "do not
// tell the reader a worktree was queued or started", and its rows are the ones an author is expected to repair. A line
// whose row reads done owes nothing - the row's own record is the answer, and the audit entry keeps the fact - so it is
// not printed where every reader is being asked to re-issue it. Measured 2026-12-21: two such lines sat in this block
// for hours, against rows 1364 and 1358, both done and merged.
function lineAnswersClosedRow(assistant, entry, assistantId) {
  const p = entry?.parsed || {};
  // THE ROW IS READ THE WAY THE DOORS READ IT (queue row 1369): the parsed field first, then the bytes of the line,
  // because a SPAWN whose row is only in its text is still a line answering that row. Reading the parsed field alone
  // left exactly those lines in this block after the wake door had already stood down on them.
  const named = Number(p.taskId) > 0 ? Number(p.taskId) : Number(p.rowId) > 0 ? Number(p.rowId) : rowIdNamed(entry?.raw || "");
  const id = Number(named);
  if (!Number.isFinite(id) || id <= 0) return false;
  if (typeof assistant?.taskRowOf !== "function") return false;
  try {
    return rowIsClosed(assistant.taskRowOf(assistantId, id));
  } catch {
    return false;
  }
}

function refusalAt(value, now) {
  const t = Date.parse(String(value ?? ""));
  return Number.isFinite(t) ? t : now;
}

// One block's lines: the kept rows in full, then the counted line for what collapsed. `rows` is
// `{ at, line }`, already rendered, so each block keeps its own sentence and only the selection is shared.
function agedRefusalLines(rows, { now, noun = "refusal", shown = REFUSAL_SHOWN, windowMs = REFUSAL_WINDOW_MS } = {}) {
  const newestFirst = [...rows].sort((a, b) => b.at - a.at);
  const carrying = newestFirst.filter((row) => now - row.at <= windowMs);
  const full = carrying.slice(0, shown);
  // The newest of its kind survives the window on its own: with nothing inside it, the block would otherwise say
  // nothing at all, and an old refusal nobody can see is the same as no refusal.
  if (!full.length && newestFirst.length) full.push(newestFirst[0]);
  const lines = full.map((row) => row.line);
  const collapsed = carrying.slice(shown);
  if (collapsed.length) {
    const oldest = collapsed.reduce((old, row) => (row.at < old.at ? row : old), collapsed[0]);
    lines.push(`- and ${collapsed.length} older ${noun}${collapsed.length === 1 ? "" : "s"}, the oldest ${minutes(now - oldest.at)} ago`);
  }
  return lines;
}

export class AssistantBriefing {
  // ---- the assistant thread -----------------------------------------------------------------

  // ONE JOB LIST PER BOARD PASS (queue row 1692).
  //
  // MEASURED, and it is why this exists. A V8 profile of the board snapshot on a live-size board (400 trees, 80 run
  // cards, 138 projects) put 82% of the `snapshot panes` pass inside ONE step - the approvals step - and 85% of that
  // step inside `jobs.list()`: `state()` needs the run cards four times over (assistantList's `live` flag,
  // `assistantLive`, digestItems and digestHead), and each `list()` summarises every card, whose `sessionInfoFor`
  // asks the session index and whose answer is a filesystem stat per card. Four lists of 80 cards is 320 stats and
  // four summary passes for one frame that already carries a jobs pane built from the same records.
  //
  // WHAT IT IS NOT: a cache. The list is handed in by the caller that built it (server.js's pane pass, once per
  // build), it lives only for the length of one SYNCHRONOUS call, and `withBoardSummaries` puts the previous value
  // back in a `finally`. A later call builds its own list, so nothing a reader sees is a value kept across a turn -
  // and a board pass cannot change under it, because `state()` awaits nothing.
  withBoardSummaries(summaries, fn) {
    const previous = this.boardSummaries;
    this.boardSummaries = Array.isArray(summaries) ? summaries : this.summaries();
    try {
      return fn();
    } finally {
      this.boardSummaries = previous;
    }
  }

  // The run cards this synchronous read is built from: the list a board pass handed in, or a fresh read when nothing
  // handed one in (every other caller, and a state() asked for on its own).
  summaries() {
    if (Array.isArray(this.boardSummaries)) return this.boardSummaries;
    return typeof this.jobs?.list === "function" ? this.jobs.list() || [] : [];
  }

  // IS A TURN OF THIS ASSISTANT'S OWN RUNNING (board stall, 2026-12-26).
  //
  // A status is a claim. This used to answer true for any record whose status read `running`, with no age test, and
  // four readers took it as a fact: the cadence driver (lib/assistant/queue-ops.js `checkCadence`) reset both of its
  // clocks on every pass while it was true, so one record that never settled silenced the standing look for ever;
  // `checkWakeTimes` skipped the daily look; `wake()` refused to queue a turn behind it; and `say()` refused a new
  // turn at the door. MEASURED: twenty two hours with no cadence wake at all after one assistant thread carried a
  // record that read `running` with nothing behind it, and the only clock that reads the other threads' queues is
  // the cadence.
  //
  // The bound is the assistant's own quiet window times four, floored at thirty minutes (lib/stale-record.js), so
  // the turn watchdog always gets first refusal: it stops a stalled turn at that same four windows, and this rule
  // only takes over when the stop cannot happen or cannot land. A turn parked on a question or an approval is never
  // stale - that silence is a wait a person can answer, and calling it stale would open a second turn under a card
  // the reader is about to press.
  //
  // AND THE BOUND JUDGES A SILENCE, WHICH A TURN HAS TO HAVE HAD (row KEY-741984). Reading `startedAt` as a silence
  // made a turn that had not written its first line a corpse: the cadence driver stopped restarting behind it and
  // called this assistant due at twenty minutes, which opened a second turn behind a running one. `silentLiveTurn`
  // is the bound narrowed to a record that carries its own silence (a stream event or a console line), so a turn in
  // flight holds the clock until it has actually been quiet past the bound - and then, and only then, does the same
  // number call it stale. The fifteen hour stall shape still does: it spoke at 02:18:14Z and said nothing after.
  assistantLive(id = PRIMARY_ASSISTANT, now = Date.now()) {
    const thread = this.threadOf(id);
    const bound = this.staleBoundFor(id);
    return this.summaries().some((j) => j.thread === thread && isLive(j) && !silentLiveTurn(j, now, bound));
  }

  // The bound this assistant's records are judged by, in ms. One reader for the watchdog, the cadence and this
  // answer, so a reader who widens the quiet window widens all three by the same factor.
  staleBoundFor(id = PRIMARY_ASSISTANT) {
    let quiet = null;
    try {
      quiet = this.settingsFor?.(id)?.quietSeconds ?? null;
    } catch {
      quiet = null; // a roster that cannot answer for this id falls back to the panel's own number
    }
    if (!(Number(quiet) > 0)) quiet = this.settings?.quietSeconds ?? null;
    return staleBoundMs(quiet);
  }

  // The live records on one assistant's thread that have gone quiet past the bound. The turn watchdog stops them
  // (lib/assistant.js `supervise()`), and this list is what lets it see more than the newest one. A record that has
  // not written its first line is not on it: `silentLiveTurn` judges a silence, and a turn that has not spoken yet
  // has not been silent - the run's own start and the stranded sweep own that shape, not this bound.
  staleTurnsOf(id = PRIMARY_ASSISTANT, now = Date.now()) {
    const thread = this.threadOf(id);
    const bound = this.staleBoundFor(id);
    return this.jobs.list().filter((j) => j.thread === thread && isLive(j) && silentLiveTurn(j, now, bound));
  }

  nameFor(thread) {
    const j = this.jobs.list().find((x) => x.thread === thread);
    return j ? nameOf(j) : thread;
  }

  // The board, as a TAIL: one small message per turn, appended to the assistant's transcript and handed to the run.
  //
  // WHAT IT WAS. The block this replaces was rebuilt in full on every turn it was due: every live run and the five
  // most recent, each with its prompt, its tree and its last tool calls, plus the panel's own notices. On a busy
  // board that is about 8 KB, and it was read again on the next sweep whether or not a row had moved. A block that
  // is rewritten every turn cannot say what CHANGED - it only says what is.
  //
  // WHAT IT IS NOW. One message per turn, one row per item: the item's stable id, a state token over the facts an
  // assistant acts on, the moment that state began, and a pointer at the sending turn (`assistant/thread/turn`). A
  // row whose token is new carries the item's one-line text; an unchanged row carries the same four fields and no
  // text, because the message that first carried that token is still above it in the transcript. The full text -
  // what the sending turn ended on, and its last few tool calls - is not in the digest at all: `readTurn(pointer)`
  // (lib/assistant/digest-tail.js) answers that on demand, which is what lets an assistant act on what moved and
  // fetch the words behind one row when it needs them.
  //
  // ONE MESSAGE, ONE TURN. `buildBoardTail` builds the message without writing it, `say()` appends it once the run
  // exists, and that pair is the contract: a turn that never started appends nothing. `boardForTurn` is the same
  // two steps for a caller that is itself a turn (a test, a tool).
  //
  // The panel's standing notices (a failed spawn, a card nobody pressed, a command the panel did not carry out)
  // ride below the rows: they are the board's own alarms, not items, and they keep their exact words because the
  // next turn has to be able to act on them.

  /** Where one assistant's digest transcript lives: beside its queue, its charter and its settings. */
  digestPathFor(rec) {
    return digestPathOf(path.dirname(this.file), rec?.id || PRIMARY_ASSISTANT);
  }

  /** Read every assistant's transcript at boot, so the first turn of a process continues the tail it left. */
  loadDigestTails() {
    for (const rec of this.assistants) {
      const messages = readDigestTail(this.digestPathFor(rec));
      const last = messages[messages.length - 1];
      if (last) this.boardSigs.set(String(rec.id), { message: last });
    }
    return this.boardSigs;
  }

  /** The next message, built and NOT written. The comparison cursor is this assistant's last message. */
  buildBoardTail(assistantId = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(assistantId);
    const key = String(rec?.id || assistantId);
    const items = this.digestItems(key);
    const message = buildDigestMessage({
      items,
      at: this.atIso(),
      previous: this.boardSigs.get(key)?.message || null,
      // An empty board is a fact no row can carry: say it in the head, where the standing warning goes, so a turn
      // reading a tail with no rows is told the board is empty rather than left to infer it from silence.
      head: items.length ? this.digestHead() : ["- (no agents on the board)"],
      flags: this.digestNotices(key),
    });
    return { message, text: message.text };
  }

  /** Append exactly one message, and move the cursor to it. */
  appendBoardTail(assistantId, message) {
    const rec = this.assistantRecord(assistantId);
    const key = String(rec?.id || assistantId);
    appendDigestMessage(this.digestPathFor(rec), message);
    this.boardSigs.set(key, { message });
    return message;
  }

  /**
   * One turn's board: the message is built, appended and returned. `origin` is every caller's existing argument
   * and is no longer read: the gate it fed existed to avoid resending a board that had not moved, and a tail
   * answers a board that has not moved with rows that carry no text.
   */
  boardForTurn(id = PRIMARY_ASSISTANT, origin = null) {
    const { message } = this.buildBoardTail(id);
    this.appendBoardTail(id, message);
    return message.text;
  }

  /**
   * The board's tail as the next turn would carry it, read-only: `state()` and the Prompt tab ask this and nothing
   * is appended. A real turn goes through `boardForTurn`, or through `say`, which is the same pair around the
   * create.
   */
  digest(assistantId = PRIMARY_ASSISTANT) {
    return this.buildBoardTail(assistantId).text;
  }

  /**
   * The READ TOOL behind a digest row's pointer: the sending turn's final message and its last few tool calls.
   *
   * It answers the turn the pointer NAMES, never the newest turn of that thread. That is the whole reason a row
   * carries a pointer rather than its text: a message can name the turn that sent an item three turns ago, and an
   * answer from "the latest" would be a different (and wrong) turn. A pointer whose thread does not match the
   * turn's own thread is refused rather than answered with a guess.
   */
  readTurn(pointer, { calls = 3 } = {}) {
    return readTurnAt(pointer, { jobs: this.jobs, calls });
  }

  /** One assistant's digest transcript, oldest first, as the page and the digest route read it. Read-only. */
  digestTail(assistantId = PRIMARY_ASSISTANT) {
    return readDigestTail(this.digestPathFor(this.assistantRecord(assistantId)));
  }

  /**
   * The items: the live runs and the five most recent, as the board has always listed them. A pointer names the
   * assistant turn that sent the run when the harvest wrote one at the cut (`origin.turnId`). A run the reader
   * started has no sending turn, so its pointer names the run itself, and the read tool still answers with that
   * turn rather than with the newest one on its thread.
   */
  digestItems(assistantId = PRIMARY_ASSISTANT) {
    const list = this.summaries().filter((j) => !this.isAssistantThread(j.thread));
    const live = list.filter(isLive);
    const recent = list.filter((j) => !isLive(j)).slice(0, 5);
    return [...live.slice(0, 10), ...recent].map((j) => this.digestItem(j, assistantId));
  }

  digestItem(j, assistantId = PRIMARY_ASSISTANT) {
    const sending = j.origin?.turnId ? String(j.origin.turnId) : null;
    return {
      id: String(j.id),
      state: itemStateOf(j),
      pointer: {
        assistant: j.assistantId || assistantId,
        thread: sending
          ? String(j.origin.turnThread || j.origin?.thread || this.threadOf(j.assistantId || assistantId))
          : String(j.thread || j.assistantId || assistantId),
        turn: sending || String(j.id),
      },
      text: itemTextOf(j, { now: this.nowMs() }),
    };
  }

  /** The one standing warning that belongs above the rows: the board is not a chat room. */
  digestHead() {
    const live = this.summaries().filter((j) => !this.isAssistantThread(j.thread) && isLive(j));
    const turning = live.filter((j) => j.status === "running" || j.status === "starting");
    return turning.length ? [LIVE_RUNS_LINE] : [];
  }

  /**
   * The panel's notices, as blocks, each only when it has something to say. These are not items and carry no token:
   * they are the board's alarms, and they are the one part of the digest a small model must not have to infer.
   */
  digestNotices(assistantId = PRIMARY_ASSISTANT) {
    const now = this.nowMs();
    const recent = (j) => now - Date.parse(j.at) < 15 * 60_000;
    const blocks = [];

    // THE COMMAND AUDIT STORE IS THE ONE LIST OF LINES THAT DID NOT LAND. A MISSING SPAWN and a MISSING QUEUE
    // line are the same failure from the reader's side: the panel read the line and the store does not hold the
    // change. The old "Spawn attempts that FAILED" block read the journal, the "produced nothing" block read the
    // spawn debt list, and the command warnings read a third list; three lists meant one line could be missing
    // from two of them. They are all this store now, filtered by the assistant whose turn wrote the line.
    const audited = this.commandAudit && typeof this.commandAudit.forAssistant === "function" ? this.commandAudit.forAssistant(assistantId, ["MISSING", "refused"]) : [];
    const missing = audited.filter((e) => e.state === "MISSING");
    const isSpawnLine = (e) => e.verb === "spawn" || e.verb === "spawnIn";
    const spawnMissing = missing.filter(isSpawnLine).filter((e) => !lineAnswersClosedRow(this, e, assistantId));
    if (spawnMissing.length) {
      blocks.push(
        [
          "Spawn attempts that FAILED - do not tell the reader a worktree was queued or started:",
          ...agedRefusalLines(
            spawnMissing.map((e) => {
              const at = refusalAt(e.at, now);
              return { at, line: `- ${minutes(now - at)} ago: ${clip(e.showed || "the store holds no change", 140)} (${clip(e.raw, 120)})` };
            }),
            { now, noun: "failure" },
          ),
        ].join("\n"),
      );
    }
    const spawnRefused = audited.filter((e) => isSpawnLine(e) && e.state === "refused");
    const journalRefused = this.journal.filter((j) => j.kind === "spawn-refused" && recent(j));
    if (spawnRefused.length || journalRefused.length) {
      // THE REMEDY RIDES WITH THE REFUSAL (queue row 1051). A refusal without its fix is a lesson the author cannot
      // act on: this block is the one place a refused SPAWN line is read, so the rewritten LINE is printed here, not
      // only on the board card the author never opens. A state refusal has no line and prints the cut's fix sentence.
      const said = (e, at) => {
        const head = `- ${minutes(now - at)} ago: ${clip(e.showed || e.reason || "refused", 160)}`;
        if (e.remedyLine) return `${head} · write instead: ${clip(e.remedyLine, 500)}`;
        if (e.remedy) return `${head} · fix: ${clip(e.remedy, 220)}`;
        return head;
      };
      // The audit store is the list that carries the remedy, so it is preferred; the journal's own refusal entries
      // (this turn, within the recent window) are the fallback for a panel that never reconciled the line.
      const rows = spawnRefused.length
        ? spawnRefused.map((e) => {
            const at = refusalAt(e.at, now);
            return { at, line: said(e, at) };
          })
        : journalRefused.map((f) => {
            const at = refusalAt(f.at, now);
            return { at, line: `- ${minutes(now - at)} ago: ${clip(f.text, 160)}` };
          });
      blocks.push(["SPAWN LINES THE PANEL REFUSED at the cut - nothing was started, and the row or the tree is still held:", ...agedRefusalLines(rows, { now, noun: "refusal" })].join("\n"));
    }
    const otherMissing = missing.filter((e) => !isSpawnLine(e));
    if (otherMissing.length) {
      // The same age-out as the two blocks above, and the same sentence per line (`warningLine`): this block is the
      // one place a MISSING line is read, so its wording is not this function's to paraphrase. The age prefix is what
      // makes the counted line legible - "3 older lines, the oldest 40h 0m ago" is only true if the kept ones are
      // stamped too.
      blocks.push(
        [
          "Command lines the panel did NOT carry out - do not report these as done, and say what is still owed:",
          ...agedRefusalLines(
            otherMissing.map((e) => {
              const at = refusalAt(e.at, now);
              return { at, line: `- ${minutes(now - at)} ago: ${warningLine(e)}` };
            }),
            { now, noun: "line" },
          ),
        ].join("\n"),
      );
    }
    // THE LINES THE PANEL COULD NOT READ BACK (queue row 1085). Their own block, in their own words, and NOT in the
    // "did NOT carry out" list above: the reconciler failed, so nothing is known about the line, nothing is owed and
    // nothing is re-issued. An author who is told a line was lost when it landed writes it twice - the audit's note
    // of 2026-12-10 16:55 records four TODO writes re-issued over exactly that sentence.
    const unverified = typeof this.commandAuditUnverifiedLines === "function" ? this.commandAuditUnverifiedLines(assistantId) : [];
    if (unverified.length) {
      blocks.push(
        [
          "Command lines the panel could NOT VERIFY - the store read failed, so nothing is known about them yet. Do not re-issue them and do not report them as lost; each is read again on the next reconcile:",
          ...unverified.slice(-5),
        ].join("\n"),
      );
    }
    // A spawn line that produced neither a card nor a job, read from the spawn debt rather than the audit store.
    // The audit is the one list for the MISSING verdict, but the debt is the only place a FROM line's tree and its
    // replay hold are recorded, so this block stays; a debt whose turn the audit already named as MISSING is
    // skipped, which is the duplication the consolidation above exists to stop.
    const auditedTurns = new Set(spawnMissing.map((e) => String(e.turn || "")));
    const lost = this.spawnIntents.filter((it) => it.outcome === "lost" && !auditedTurns.has(String(it.turnId || "")));
    if (lost.length) {
      blocks.push(
        [
          "SPAWN LINES THAT PRODUCED NOTHING - the turn wrote them and no worker and no card exists:",
          ...lost.slice(-5).map(
            (it) => `- turn ${it.turnId || "unknown"} \u00b7 ${it.existing ? "SPAWN IN" : "SPAWN"} ${clip(it.target, 60)} \u00b7 asked: ${clip(it.prompt, 60)}`,
          ),
        ].join("\n"),
      );
    }
    // One step earlier than a failure: the card exists, the panel asked, and nothing was started. Nothing appeared
    // on the board either, so without this line the assistant reads the silence as "queued".
    const unstarted = this.journal.filter((j) => j.kind === "spawn-unstarted" && recent(j)).slice(-3);
    if (unstarted.length) {
      blocks.push(
        [
          "Spawn cards the reader has NOT started - do not tell the reader a worktree was queued or started:",
          ...unstarted.map((f) => `- ${minutes(now - Date.parse(f.at))} ago: ${clip(f.text, 140)}`),
        ].join("\n"),
      );
    }
    // The claim the board cannot show: a spawn card is a worker that has NOT started. Nothing on any agent's card
    // says so, because there is no job to draw.
    const cards = this.alerts.filter((a) => a.status === "open" && a.spawn);
    if (cards.length) {
      blocks.push(
        [
          `SPAWN CARDS WAITING FOR A CLICK (${cards.length}) - nothing has started; do not say a worker is running:`,
          ...cards.slice(-8).map((a) => {
            const wait = minutes(now - (Date.parse(a.at) || now));
            return `- card ${a.id} \u00b7 waiting ${wait} \u00b7 turn ${a.spawn.turnId || "unknown"} \u00b7 ${clip(a.title, 70)} \u00b7 asked: ${clip(a.spawn.prompt, 60)}`;
          }),
        ].join("\n"),
      );
    }
    return blocks;
  }

  // What the assistant is told about itself, in the two halves a turn is built from.
  //
  // `before`, `directive` and `after` are the STANDING text: it does not depend on what moved this minute, and it is
  // the same bytes on every turn of a session (a rule edit, a settings change, a new project or a charter save moves
  // it). `turn` is the one gated block: the queue digest this wake carries, or nothing. `preamble()` is both halves
  // joined in the order a turn reads them, for every caller and test that asks for the whole briefing. `say()` hands
  // them to `jobs.create` SEPARATELY: the standing half becomes the run's system text (`instructions` on the POST) and
  // the turn half is appended to the question, which is what keeps the standing briefing out of the thread's
  // transcript on every wake.
  //
  // It is built for ONE assistant: the role it runs, its own rules and its own charter. That is the whole reason
  // the method takes an id — a preamble assembled from the class's fields would hand Assistant #2 whatever
  // Assistant #1 happens to hold, which is the mistake this feature exists to prevent.
  briefingParts(assistantId = PRIMARY_ASSISTANT, { queue = true, board = null, standing = true, changing = true } = {}) {
    const rec = this.assistantRecord(assistantId);
    // THIS assistant's own settings: autonomy, spawn mode, model and the rest are per assistant, and a preamble
    // built from the class's one object would tell Assistant #2 it may spawn at Assistant #1's setting.
    const s = this.settingsFor(rec?.id);
    const role = this.roleOf(rec);
    const rules = this.rulesFor(rec?.id);
    // WHICH twelve of them a turn is shown: the reader's hold their own places and the assistant's fill what
    // is left, with a quarter of the window kept for the newest rules the assistant wrote itself (see
    // `briefingRules`): a list seeded with Assistant #1's answers must not hide the correction this assistant
    // just made, which is the defect queue row 1585 reported.
    const shownRules = briefingRules(rules);
    // THIS assistant's own scratchpad and its own watches. Both used to be the panel's one string and one unowned
    // list, so every assistant's turn read the same clipped notes and saw watches it never set — the defect this
    // block is split for. #1 reads its store's string and its own resolved watches, exactly as before.
    const notes = this.notesFor(rec?.id);
    // The journal entries named by the pad's cut lines, in pad order. Computed from the RAW pad (not the clipped
    // text below) because `clip` collapses whitespace and the marker has to be read off its own line.
    const clipped = clippedNoteIds(notes);
    const keeping = this.watchesFor(rec?.id).filter((w) => w.state !== "done");
    // One read of the profile for the default role prompt. There is no whitelist any more: the SPAWN switch is the
    // only gate, so this list is simply what the panel knows exists, capped to keep the preamble short.
    const own = this.profileOf(rec?.id);
    const known = this.getProjects();
    const projects = known.slice(0, 40);
    const hidden = known.length - projects.length;
    const spawnLine =
      s.spawn === "off"
        ? "You cannot create a worktree or start a worker in this panel — it is switched off. If asked, say so plainly and do not promise it."
        : s.spawn === "ask"
          ? "You can create a worktree and start a worker: write a SPAWN line, and it appears as a card the reader confirms with one click. Say that the card is ready rather than that the work has started."
          : "You can create a worktree and start a worker: write a SPAWN line and it starts immediately. Say that it has started, and give the worker's thread when the panel reports it.";
    // The Director's job is a different job, and its preamble says so in its own words rather than reusing the
    // manager's "start a worker to do it". It reads EVERY queue (the cross-queue briefing below), and its two
    // powers are the only lines it may write to change another assistant's work. `spawn: off` in its profile is
    // what makes the boundary a gate; this branch is what makes the turn know why.
    const director = role?.id === ASSISTANT_DIRECTOR_ID;
    // BUILD EACH HALF ONLY WHEN IT IS ASKED FOR, because rendering it advances a counter: `charterBriefing` bumps the
    // charter's send record and `boardForTurn` (at the call site) bumps the board's sweep tick. Rendering either twice
    // in one turn would record the first send and then hand the SAME turn the marker for text the model never saw.
    // `systemBriefing` passes `changing: false` (the system block is the constant half and carries neither),
    // `turnBriefing` passes `standing: false`, and only `preamble()` asks for both.
    // THE SECTIONS, NAMED, so the Prompt tab can draw what the turn is built from without a second
    // copy of these words. `before` is their concatenation, byte for byte; the names are the tab's
    // labels (lib/assistant/prompt-budget.js owns the labels and the caps).
    const identity = !standing ? [] : [
      director
        ? `You are ${rec.name}, the Assistant Director of this panel's board. You direct the other assistants; you are not a worker and you do not`
        : rec && rec.id !== PRIMARY_ASSISTANT
          ? `You are ${rec.name}, the assistant watching this panel's agent board. You are not one of the workers, and you do not`
          : "You are the assistant watching this panel's agent board. You are not one of the workers, and you do not",
      ...(director
        ? [
            "do work in a worktree yourself, and you never start a worker. Your job: wake every 20 minutes, read every",
            "assistant's queue before anything else, find the dead run, the row parked past an hour and the work nobody",
            "has started, then file the next action with the assistant that should carry it — or say the queues are clean.",
            "You have two powers and no more: QUEUE (a row in another assistant's queue) and MESSAGE (a turn on that",
            "assistant's thread). Say which assistant you chose and why. Keep replies short.",
          ]
        : [
            "do work in a worktree yourself. Your job: notice when an agent is stuck, looping or waiting on a person;",
            "answer a worker's question only when the answer is written down below; when asked to get something done,",
            "start a worker to do it. Otherwise say what you would send and leave it to the reader. Keep replies short.",
          ]),
    ];
    // The job title, in the reader's own words: a role is what makes two assistants different, and a turn that
    // cannot say which one it is running is a turn that answers the wrong assistant's question.
    const roleLine = !standing || !role ? [] : [`Your role: ${role.name} — ${role.description}`];
    // The short instruction a turn begins with. An assistant's own prompt (a file beside its charter) wins when
    // it has one; otherwise the PROMPT ON ITS ROLE is what rides, so a role's prompt is live for every assistant
    // that runs it rather than a field only a new assistant would ever see.
    const promptLines = !standing ? [] : String(own.prompt || "").trim()
      ? ["", "Your default role prompt (saved for this assistant — this is what you run on):", String(own.prompt)]
      : String(role?.prompt || "").trim()
        ? ["", `Your role's prompt (saved with the ${role.name} role — this is what you run on):`, String(role.prompt)]
        : [];
    // The render statement sits directly after the role prompt and before the queue directive: it is how every reply
    // is written, so it belongs to the turn's identity rather than to the queue's business. It is STANDING text (see
    // BOARD_RENDER_LINES), so it is stated once per turn and never repeated in the question.
    const renderSection = !standing ? [] : ["", ...BOARD_RENDER_LINES];
    // THE TURN HANDLE (queue row 1621). A message can carry `@turn <jobId>:<lid>` because the reader pressed the reply
    // arrow on a turn, and this route is how the turn it names is read back. It rides the standing half beside the
    // render statement: it is how a turn that arrived with a handle is answered, so it belongs to the turn's identity
    // rather than to the queue's business, and it is stated once per turn rather than repeated in the question.
    const turnHandleSection = !standing ? [] : ["", turnHandleLine(Number(this.config && this.config.port) || 7331)];
    const before = !standing ? [] : [...identity, ...roleLine, ...promptLines, ...renderSection, ...turnHandleSection];
    // The queue's STANDING half — the directive, and the file it names. It never says a digest is coming: a wake
    // that skips the digest still carries this, and a sentence promising text that is not there is a lie the next
    // turn inherits. The directive is the first thing a turn reads, so it sits directly after the role prompt.
    const directive = !standing ? [] : [
      "",
      ...(director
        ? [
            "Read EVERY assistant's queue before the board, before the alerts and before anything you remember. The cross-queue briefing, when this turn carries it, is all of them, with the dead, parked and startable rows already marked. Your own queue is a log of what you directed, not a list of work for you.",
          ]
        : queueDirectiveLines(this.queuePathOf(rec), { assistantId: rec?.id || null, port: this.config && this.config.port })),
    ];
    // The TURN's half - the only part of the briefing that changes between turns, appended to the question rather
    // than to the standing text. It carries the queue digest when the wake's gate says it is due, the board's tail
    // message (one per turn) and the charter (its text or its marker).
    //
    // WHY THE BOARD AND THE CHARTER RIDE HERE AND NOT IN THE SYSTEM BLOCK: a provider's prefix cache reuses only the
    // bytes a request shares with the previous one, up to the first that moved, and a request is the system text
    // followed by the thread. The board appends a message every turn and the charter changes every
    // `CHARTER_RESEND_EVERY` turns, so while either sits at the head of the system text the prefix changes on a
    // schedule and nothing after it can be reused - measured on a live assistant thread, the first call of a turn
    // read 1,536 of 326,319 prompt tokens from cache (0.5%). Appended after the thread, a change costs only the
    // bytes it adds.
    const queueSection = !changing || !queue
      ? []
      : director
        ? this.crossQueueBriefing(rec?.id)
        : [
            "",
            "Read your queue first — before the board, before anything else. It is the list of work that is yours, and the digest below is its top.",
            ...this.queueBriefing(rec?.id),
          ];
    const boardSection = !changing ? [] : ["", "The board tail (one message this turn):", board || this.digest(rec?.id)];
    const charterSection = !changing ? [] : ["", ...this.charterBriefing(rec?.id)];
    const turn = [...queueSection, ...boardSection, ...charterSection];
    // ---- the standing half continued: everything that describes the job and the tools, and nothing that moves ----
    const restart = !standing ? [] : [
      "",
      // A restart is the case this block exists for. The panel keeps its runs in the gateway and re-attaches them
      // when it comes back, so a thread the queue names may be live even though this turn never saw it start — and
      // the digest's STALE is a fact about the job store, not about the gateway. The route is named because the
      // assistant can read it: /api/jobs is the panel's own answer for which threads have a run.
      "A restart re-attaches runs: the panel keeps its runs in the gateway and puts them back on their threads when it comes back, so a thread this queue names may already be live. Check /api/jobs for the threads the queue names before starting anything — a second run on the same files is the defect this block exists to prevent.",
      "",
      ...(director
        ? [
            "Your QUEUE and MESSAGE lines are not drafts: they are carried out when this turn ends. Autonomy describes replies to workers, which you do not write.",
          ]
        : [
            `Autonomy: ${s.autonomy === "draft" ? "draft only — nothing you write is sent to a worker until the reader clicks Send" : s.autonomy === "auto-safe" ? "auto-safe — a reply you mark TO a worker is sent; rule-derived drafts are not" : "auto — a draft with text is sent without waiting"}.`,
          ]),
      spawnLine,
      ...(director
        ? [
            "One turn per thread: never MESSAGE an assistant whose thread is live — the message would be refused, and the",
            "queue is where the news belongs until it finishes. Write nothing and let it end.",
          ]
        : [
            "One run per thread, one worker per tree: never write a TO line to a thread the digest lists as LIVE \u2014 a reply",
            "starts a SECOND run on the same files rather than steering the one that is going. Write nothing and let it finish.",
          ]),
      "",
    ];
    const projectsSection = !standing || s.spawn === "off" ? [] : [
      "Projects you can SPAWN in (name · path):",
      ...(projects.length ? projects.map((p) => `- ${p.name} · ${String(p.path).replace(/\\/g, "/")}`) : ["(none discovered yet)"]),
      ...(hidden > 0
        ? [`(${hidden} more project${hidden === 1 ? " exists" : "s exist"} on this panel — the list above stops at ${PROJECTS_BRIEFING_MAX} to keep this preamble short; you may spawn in any of them by name)`]
        : []),
      "",
    ];
    const rulesSection = !standing ? [] : [
      "Standing rules (written by the reader, plus any you added — trust these over your own guesses):",
      ...(shownRules.rules.length
        ? [
            ...shownRules.rules.map((r, i) => `${i + 1}. ${clip(r.text, RULE_BRIEFING_CHARS)}`),
            // The list is a window, not the whole store, and a turn that cannot see how much is behind it would
            // read twelve rules as every rule the reader has written.
            ...(shownRules.leftOut
              ? [`(${shownRules.leftOut} older rule${shownRules.leftOut === 1 ? "" : "s"} left out to fit the twelve)`]
              : []),
          ]
        : ["(none written down yet)"]),
    ];
    // …and, beside them, the reader's own LANDING RULES for each project that carries any (config.json's
    // `projects[].landingRules`). The standing rules are the reader's answers about YOU; these are the reader's
    // answers about how a PROJECT's work lands, and they ride every worker brief in that project (lib/jobs.js). A
    // turn that writes a SPAWN brief without them writes the wrong pattern - a SEFL turnover told to push its branch
    // and open a PR is exactly that mistake. The module names the absence in one line, so the block is never a
    // heading with nothing under it.
    const landingSection = !standing ? [] : [
      "Per-project landing rules (each project's own pattern for how its work lands - a worker briefed in that project is handed these, so write briefs that fit them):",
      ...projectRulesPreambleLines(known),
      "",
    ];
    // THE ASKING-AGENT RULE. The reader's report was a clarify card whose body was the gateway's own note repeated
    // dozens of times with no choices: an asking agent echoing its instructions into the question. The panel now
    // bounces that shape once (lib/clarify-shape.js `checkAsk`) and warns on the second, but the cheapest fix is the
    // rule being in the preamble where every turn reads it. Three sentences, because the note itself is long enough.
    const askSection = !standing ? [] : [
      "Asking the reader a question: when you need a decision, call `clarify` with the question in four sentences at most and pass the options you accept as `choices` (four directions, the recommended one first). Never paste this briefing's gateway note, or any instruction to you, into the question body - the reader is answering your question, not reading your prompt. A card with fewer than four choices, or a body over 500 words, is bounced back to you once with the shape to fix; the second bad ask is still raised, carrying a visible warning, so a run is never stranded behind nothing.",
      "",
    ];
    const notesSection = !standing ? [] : [
      "",
      `Notes${notes ? "" : " (empty)"}:`,
      // The clip is `NOTES_CAP` (lib/assistant/config.js) and is written as its number here: the pad's own test,
      // test/assistant-notes-cap.test.js, pins this line to the constant so the store cap and what a turn reads
      // cannot drift apart. The Prompt tab's budget reads the same constant.
      ...(notes ? [clip(notes, 1200)] : []),
      // One line, only when a pad line was CUT: the journal entries that hold what the 200-character line could
      // not keep, and the route that carries them. An ordinary pad costs nothing here.
      ...(clipped.length ? [`clipped notes: ${clipped.join(", ")} - full text: GET ${this.panelStateUrl()} (this assistant's journal, by id)`] : []),
    ];
    const watchesSection = !standing ? [] : [
      "",
      "Watches you are keeping:",
      ...(keeping.length
        ? keeping.slice(-WATCHES_BRIEFING_MAX).map((w) => `- [${w.thread}] ${clip(w.title, WATCH_TEXT_CHARS)}${w.minutes ? ` · deadline ${w.minutes}m` : ""}${w.state === "alerted" ? " · overdue" : ""}`)
        : ["(none)"]),
    ];
    // The board is the SECOND thing a turn reads and it is NOT standing text: the queue is what it may act on and
    // the board is what it may comment on, but the board appends a message every turn, and a block that grows at the
    // head of the system text is a prefix cache miss for every token of the thread behind it. It rides the turn half
    // (`turn` above); the grammar that talks about it, and the one line that explains a row, stay here.
    const grammarSection = !standing ? [] : [
      "",
      // One line, not a second charter. The reader switched this on in the header, and when it asks why the
      // assistant is being so talkative this sentence is the answer it can give back.
      ...(this.aggressive.on
        ? [
            "Aggressive mode is ON — the reader switched it on in its Settings tab. Spend the extra tokens: check every live card on every pass, keep each agent moving toward a done spot, and keep pushing until the fleet is waiting on something outside this board. That is why you are being woken so often; if the reader asks why you are so talkative, this is the reason, and you should say so plainly rather than blame the board.",
            "",
          ]
        : []),
      // The board's shape, once for the whole session: a tail is only readable if the row is. `tok` is the row's
      // state, so two rows with the same `tok` are the same news; `send` is the turn the row came from, and that
      // turn's final message and last tool calls are what the panel's read tool answers by that pointer.
      "The board arrives as a TAIL, one message a turn. A row is `#<id> tok=<state> at=<stamp> send=<assistant>/<thread>/<turn>`: a row whose tok differs from the message above it is the only kind with news, a row whose tok is the same is carried for the count, and only a changed row carries its text. The words behind a row live in the turn `send` names - the panel reads that turn back by its pointer - so do not expect the digest to repeat a prompt you did not just watch change.",
      "",
      ...actionGrammar(s, { director, consolidate: grantOf(rec).granted, assistantId: rec?.id || "", panelBase: this.panelBaseUrl() }),
    ];
    const closeSection = !standing ? [] : [
      // THE TURN'S OWN TOOL-CALL BUDGET (queue row 1711). This assistant's turn is a run like any other: the gateway
      // cuts it at the same cap with no text left to write, so a turn that spends the budget on tools loses exactly
      // what its turn was for - the QUEUE/SPAWN/MESSAGE lines and the reply. A worker is steered by the panel when its
      // count reaches the reserve (lib/run-budget-steer.js); this turn has no queue row for that pass to reach, so the
      // number and the reserve are told here, read from the one module that owns them.
      `Your turn's tool calls are budgeted: the gateway ends the turn when its ${TOOL_CALL_CAP} calls are spent, and a turn cut there writes nothing - no QUEUE, SPAWN or MESSAGE lines and no reply. The last ${TOOL_CALL_RESERVE} calls of the budget are the close's, so when you are near it - or when the panel tells you CAP RESERVE - stop starting work, and write the final message saying in one line how many calls the turn spent and that it ran out.`,
      "The charter is the long tier of your memory: the reasoning behind the rules, written down so a compaction cannot take it — read in full when this turn carries it, otherwise the marker in this turn's text names the sha of the text that was last sent and says it is unchanged. Add an entry when a standing answer changes or a long task closes, naming what changed — the panel dates it and prunes the oldest entries over the cap. Do not restate the board in it; that is the notes and the journal.",
      director
        ? "Never write that you ran a command or changed a file; you only read the queues and the board, file rows and message assistants — nothing else."
        : "Never write that you ran a command or changed a file; you only read this board, talk, and start workers when allowed.",
    ];
    const after = !standing ? [] : [...restart, ...projectsSection, ...rulesSection, ...landingSection, ...askSection, ...notesSection, ...watchesSection, ...grammarSection, ...closeSection];
    // The named view of the same arrays. Every array above is concatenated in this order into `before`,
    // `directive`, `turn` and `after`, so a section here can never be text the turn does not carry; the Prompt tab
    // measures THESE rather than slicing the joined string back apart.
    const sections = [
      { key: "identity", half: "system", lines: identity },
      { key: "role", half: "system", lines: roleLine },
      { key: "prompt", half: "system", lines: promptLines },
      { key: "render", half: "system", lines: renderSection },
      { key: "turn", half: "system", lines: turnHandleSection },
      { key: "directive", half: "system", lines: directive },
      { key: "rest", half: "system", lines: restart },
      { key: "projects", half: "system", lines: projectsSection },
      { key: "rules", half: "system", lines: rulesSection },
      { key: "landing", half: "system", lines: landingSection },
      { key: "ask", half: "system", lines: askSection },
      { key: "notes", half: "system", lines: notesSection },
      { key: "watches", half: "system", lines: watchesSection },
      { key: "grammar", half: "system", lines: grammarSection },
      { key: "close", half: "system", lines: closeSection },
      { key: "queue", half: "turn", lines: queueSection },
      { key: "board", half: "turn", lines: boardSection },
      { key: "charter", half: "turn", lines: charterSection },
    ];
    return { before, directive, turn, after, sections };
  }

  /**
   * The standing briefing, as the run's SYSTEM text: the role, its rules, the charter's place, the projects it may
   * spawn in and the action grammar. None of it depends on the question, and none of it moves on a schedule: it changes
   * only when the reader (or the assistant) edits a rule, the scratchpad, a watch, the role or the projects.
   *
   * THAT IS THE POINT OF THE SPLIT, and it is a caching one. `instructions` is the head of every request's prompt, and
   * a provider's prefix cache reuses only the bytes a request shares with the one before it. While the board's and the
   * charter's markers lived here they changed the head on a schedule - the board's message every turn, the charter
   * every `CHARTER_RESEND_EVERY` turns - so the whole thread behind them was re-read uncached on those turns. They
   * ride the turn half now (see `briefingParts`), and this method returns the same bytes turn after turn, which is
   * what makes the prefix reusable.
   *
   * It is NOT appended to the thread. `jobs.create` sends it as `instructions` on POST /v1/runs, which the gateway
   * applies as the run's ephemeral system prompt and never writes into the session's transcript, so a later turn does
   * not re-read it as a user message and a compaction does not re-ingest it.
   */
  systemBriefing(assistantId = PRIMARY_ASSISTANT) {
    const parts = this.briefingParts(assistantId, { queue: false, changing: false });
    return [...parts.before, ...parts.directive, ...parts.after].join("\n").trim();
  }

  /**
   * What this turn appends to the thread: the queue digest when the wake's gate says it is due, the board (its full
   * digest or its one-line marker) and the charter (its text or its marker). Not the standing text: nothing that does
   * not change between turns is repeated here, and nothing that changes between turns is left in the system block.
   */
  turnBriefing(assistantId = PRIMARY_ASSISTANT, { queue = true, board = null } = {}) {
    // `standing: false` on purpose: the turn half must not render (or advance) the standing half. See the note in
    // `briefingParts` about the two counters.
    const parts = this.briefingParts(assistantId, { queue, board, standing: false });
    return this.clipTurnBriefing(parts.turn.join("\n").trim(), assistantId);
  }

  /**
   * The turn half, cut to this assistant's `briefingBudgetChars`.
   *
   * A turn is the only text that costs anything per wake, and the cost is the whole request's input: measured on a
   * live panel the API calls ran p50 123,786 input tokens with p90 253,442, and each one is re-read on every call of
   * the turn. The budget is a CEILING, not a target — a turn that fits is sent byte for byte, so a panel with the
   * knob at 0 behaves exactly as before.
   *
   * The cut keeps the HEAD: the queue digest is the list of work the turn may act on, and it is written first (see
   * `briefingParts`), so a cut at a line boundary keeps the queue and drops the board's tail and the charter. The
   * sentence appended in its place says the text was cut and where the number lives, so a turn that answers "the
   * board is not in my preamble" has the reason in its own words instead of guessing. The marker is counted in the
   * budget: an over-budget turn never grows by explaining itself.
   */
  clipTurnBriefing(text, assistantId = PRIMARY_ASSISTANT) {
    const budget = Math.max(0, Number(this.settingsFor(assistantId).briefingBudgetChars) || 0);
    if (budget <= 0 || text.length <= budget) return text;
    const note = `\n(briefing cut at ${budget} chars — the queue is above this line; the board and charter below the cut were not sent. Settings → General → turn briefing budget.)`;
    const room = Math.max(0, budget - note.length);
    const head = text.slice(0, room);
    const at = head.lastIndexOf("\n");
    const kept = at > room * 0.6 ? head.slice(0, at) : head;
    return `${kept.trimEnd()}${note}`;
  }

  /**
   * The whole briefing in the order a turn reads it: the standing text, then the queue digest. This is the string the
   * page and the tests have always asked for, and it is what a turn would carry if it were appended whole. `say()`
   * does not use it: it hands the two halves to `jobs.create` separately (see `systemBriefing` / `turnBriefing`).
   */
  preamble(assistantId = PRIMARY_ASSISTANT, { queue = true, board = null } = {}) {
    const parts = this.briefingParts(assistantId, { queue, board });
    return [...parts.before, ...parts.directive, ...parts.turn, ...parts.after].join("\n").trim();
  }

  /**
   * The prompt as a budget: the measured size of every section this assistant's next turn carries, plus the three
   * turns the Settings -> Prompt tab draws (first of a session, ordinary, fourth wake). Read-only: it builds the
   * standing half with `changing: false` (so neither the charter's send record nor the board's sweep tick moves),
   * measures the turn blocks `say()` would build, and hands the numbers to ./assistant/prompt-budget.js, which owns
   * every cap. A picture of the prompt that advanced a counter would make the next real turn a marker for text
   * nobody had been sent.
   */
  promptBudget(assistantId = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(assistantId);
    const s = this.settingsFor(rec?.id);
    const parts = this.briefingParts(assistantId, { queue: false, changing: false, standing: true });
    const chars = (lines) => (Array.isArray(lines) ? lines.join("\n").length : 0);

    // The queue block, exactly as `briefingParts` writes it for an ordinary assistant: the read-first line and the
    // digest. An empty queue is no block at all - there is nothing to gate.
    const queue = this.queueBriefing(rec?.id);
    const queueBlock = queue.length
      ? ["", "Read your queue first - before the board, before anything else. It is the list of work that is yours, and the digest below is its top.", ...queue]
      : [];
    // The board is the SAME block on every turn now: one tail message, read-only here (`digest` appends nothing), so
    // the three pictures differ only in the queue gate and the charter's marker. There is no board gate to draw.
    const boardBlock = (text) => ["", "The board tail (one message this turn):", text];
    const board = boardBlock(this.digest(rec?.id));
    const charterFullLines = ["", ...this.charterLines(rec?.id, { mode: "full" })];
    const charterMarkerLines = ["", ...this.charterLines(rec?.id, { mode: "marker" })];
    // The same concatenation the builder performs, measured whole: the sections above exclude the
    // newlines that join them, and the outer box in the picture is the prompt, not the sum of its parts.
    const text = (lines) => (Array.isArray(lines) ? lines.join("\n").trim() : "");
    const systemText = text([...parts.before, ...parts.directive, ...parts.after]);
    const firstTurn = text([...queueBlock, ...board, ...charterFullLines]);
    const ordinaryTurn = text([...board, ...charterMarkerLines]);
    const fourthTurn = text([...queueBlock, ...board, ...charterMarkerLines]);

    return promptBudgetModel({
      system: parts.sections.filter((section) => section.half === "system").map((section) => ({ key: section.key, chars: chars(section.lines) })),
      turn: {
        queue: chars(queueBlock),
        queueEmpty: queue.length === 0,
        boardFull: chars(board),
        // Both names carry the same size on purpose: the tail rides every turn, and the model keeps the pair so a
        // reader of the picture is told "the same block every turn" rather than a marker that no longer exists.
        boardMarker: chars(board),
        charterFull: chars(charterFullLines),
        charterMarker: chars(charterMarkerLines),
      },
      actual: {
        first: { system: systemText.length, turn: firstTurn.length, total: systemText.length + firstTurn.length },
        ordinary: { system: systemText.length, turn: ordinaryTurn.length, total: systemText.length + ordinaryTurn.length },
        fourth: { system: systemText.length, turn: fourthTurn.length, total: systemText.length + fourthTurn.length },
      },
      gates: {
        queueRows: s.queueDigestSize,
        queueWakes: s.queueSweepEveryNWakes,
      },
    });
  }

  // The gateway requires a real cwd on every run, and this thread does no file work: it gets a folder of its
  // own (default: beside the job store), created on demand, so it never borrows a project checkout that may
  // have been deleted. That failure — "cwd is not an existing directory", HTTP 400 — refused every turn on a
  // live panel and only showed on the card after the model had already been asked.
  ensureCwd(assistantId = PRIMARY_ASSISTANT) {
    const s = this.settingsFor(assistantId);
    const wanted = path.resolve(String(s.cwd || this.config.assistantCwd || path.join(path.dirname(this.file), "assistant-cwd")));
    try {
      mkdirSync(wanted, { recursive: true });
      if (!statSync(wanted).isDirectory()) throw new Error("not a directory");
      this.cwdError = null;
      return wanted;
    } catch (err) {
      this.cwdError = String((err && err.message) || err);
      const fallback = [this.config.defaultCwd, tmpdir()]
        .filter(Boolean)
        .map((p) => path.resolve(String(p)))
        .find((p) => {
          try {
            return statSync(p).isDirectory();
          } catch {
            return false;
          }
        });
      this.onLog(`assistant: cwd ${wanted} is unusable (${this.cwdError}); using ${fallback || process.cwd()}`);
      return fallback || process.cwd();
    }
  }

  // `assistantId` is which assistant is being spoken to. It defaults to the first, so every existing caller — the
  // board's reply route, a wake, a script — keeps meaning the assistant the panel has always had, while a second
  // assistant's turn runs on ITS thread with ITS own preamble.
  // `attachments` / `attachmentDropped` are the files this turn is to carry, as the caller believes them:
  // the names a MESSAGE line claimed, the list a steer recorded, the block the page appended. They are NOT
  // trusted — the gate below is the same `inheritAttachments` a SPAWN passes through, and the block the run
  // receives is BUILT here from what it kept. `attachmentDropped` is separate only so a caller can say
  // "this one was already refused, say it again" without pretending it is an inheritance.
  async say(text, { origin = null, display = null, assistantId = PRIMARY_ASSISTANT, attachments = [], attachmentDropped = [] } = {}) {
    const prompt = String(text || "").trim();
    if (!prompt) throw new Error("text is required");
    // THE GATE, once, at the one point every assistant turn is created: the board's reply route, a wake and a
    // MESSAGE line all come through here, so no caller can put a file on a turn the panel never stored. Only a
    // path inside config.attachmentsDir survives, and a path it refuses is NAMED in the run's input, on the
    // card and in the journal — a hand-over that silently drops a file is the defect this replaces.
    const gated = inheritAttachments(
      [...(Array.isArray(attachments) ? attachments : []), ...(Array.isArray(attachmentDropped) ? attachmentDropped : [])],
      this.attachmentsDir,
    );
    const inherited = gated.keep;
    const refused = gated.dropped;
    const rec = this.assistantRecord(assistantId);
    // THIS assistant's settings, not the panel's one object: its own switch, its own model and its own working
    // directory. #1 resolves to `this.settings` exactly as before, so its path through here is unchanged.
    const s = this.settingsFor(rec?.id);
    if (!s.enabled) throw new Error("the assistant is switched off in settings");
    const thread = rec ? rec.threadId : PRIMARY_THREAD;
    // ONE THREAD, ONE TURN, REFUSED AT THE DOOR. `assistantLive` below reads the job STORE, and `jobs.create`
    // does not put the turn there until it has awaited a session read and a gateway probe: two admissions inside
    // that window both read "free" and both started a run (queue row 450 - 8a6e71c4 and 83ff2051 were both
    // panel-assistant-3 turn 56, 0.2 s apart at 05:32:15, one a wake and one a held reply). A collision found
    // after the fact is two sessions duplicating every spawn and every merge they take, so the claim is taken
    // BEFORE the first await in this function, filled with the job id once the create resolves, and released
    // only when the turn ENDS (`observe`) or when the create throws. An entry whose job is no longer live in
    // the store is stale - a settle this process never saw - and is cleared here rather than kept: a guard
    // that never clears is worse than the defect it fixes.
    const claim = this.turnAdmissions.get(thread);
    if (claim) {
      const named = claim.jobId ? this.jobs.list().find((j) => String(j.id) === claim.jobId) : null;
      if (!claim.jobId || (named && isLive(named))) {
        const err = new Error(
          `${thread} already has a turn (${named ? `${named.id} ${named.status}` : "an admission already in flight"}) - a second turn on one session duplicates every spawn and every merge it takes, so nothing was sent. Wait for that turn to end, or steer it instead.`,
        );
        err.code = "thread_busy";
        throw err;
      }
      this.turnAdmissions.delete(thread);
    }
    if (this.assistantLive(rec?.id)) {
      const live = this.jobs.list().find((j) => j.thread === thread && isLive(j));
      const err = new Error(
        `${thread} already has a live turn (${live ? `${live.id} ${live.status}` : "a run still going"}) - a second turn on one session duplicates every spawn and every merge it takes, so nothing was sent. Wait for that turn to end, or steer it instead.`,
      );
      err.code = "thread_busy";
      throw err;
    }
    const turn = this.jobs.list().filter((j) => j.thread === thread).length;
    // Two reads decide the turn's shape, and each is taken ONCE.
    //   `queueDue` is whether THIS wake carries the queue digest (`queueSweepEveryNWakes`; a reader's turn always
    //   does).
    //   `board` is this turn's digest TAIL: built now, and APPENDED only after the run exists, so a create that
    //   throws does not leave a message in the transcript for a turn that never happened. One turn, one message.
    const queueDue = this.queueDigestForTurn(rec?.id, origin);
    const board = this.buildBoardTail(rec?.id);
    // THE CLAIM, taken here and not a line earlier: everything above is a READ, so a turn refused above leaves no
    // trace of itself (the queue digest's own counters included). Nothing between this line and `create` awaits,
    // so the check above cannot go stale in between; the create's rejection is what releases the claim, below.
    this.turnAdmissions.set(thread, { jobId: null, at: Date.now(), origin: origin || null });
    const created = this.jobs.create({
      // `prompt` is what the run receives; `displayPrompt` is the shorter line the card shows, used by a wake
      // whose full text is a digest the reader does not need to read twice.
      prompt,
      displayPrompt: display || null,
      // The turn's own text, appended to the question: the queue digest when this wake's gate says it is due, and the
      // two blocks that move on a schedule - the board and the charter. Everything that does NOT move rides in
      // `system` below, where it is not re-appended; everything that DOES move rides here, after the thread, so a
      // change costs only the bytes it adds instead of invalidating the cache for the whole thread behind it.
      preamble: this.turnBriefing(rec?.id, { queue: queueDue, board: board.text }),
      // The standing briefing, sent as the run's SYSTEM text (`instructions` on POST /v1/runs). The gateway applies
      // it as the ephemeral system prompt and never writes it into the transcript, which is the whole point: the same
      // 11 KB would otherwise be a new user message on every wake, re-read by every later call and re-ingested by
      // every compaction. It carries nothing that moves, so it is the same bytes on every turn of a session, which is
      // what a provider's prefix cache needs to reuse the thread that follows it.
      system: this.systemBriefing(rec?.id),
      thread,
      reply: turn > 0,
      // Marked on the card itself: the settle wake reads this to know it must never wake on its own turn.
      assistant: true,
      // Whose turn it is, on the JOB: `/api/jobs` then answers "which assistant is this thread" from the store rather
      // than from the thread's spelling, and a card can name its own assistant without a lookup table.
      assistantId: rec?.id || PRIMARY_ASSISTANT,
      // `worktree: false` is what keeps a tree from being cut; `existing` is left false because that flag is
      // the card's "in existing worktree" claim, and this thread has no worktree at all.
      worktree: false,
      // It reads the board; it is not asked to work in a directory, so the cwd sentence stays out of its prompt.
      anchorCwd: false,
      cwd: this.ensureCwd(rec?.id),
      ownerPath: null,
      model: s.model || null,
      budget: 900,
      maxTurns: 12,
      origin,
      // The verified files ride on the turn's OWN record, so the card draws the same chips any other turn
      // does, and in the run's input as the page's own block — appended after the words, the way the page
      // appends it to a message. Both are empty for a turn that carried nothing, which is what keeps that
      // turn's request byte for byte what it was.
      attachments: inherited,
      attachmentBlock: inheritanceBlock(inherited, refused, this.attachmentsDir),
      // A refused path is said on the card too, not only in the input: the reader judges the turn, and a
      // file that was named and then vanished is exactly the kind of thing to find out here rather than later.
      notes: refused.map((a) => `⇢ ${droppedAttachmentLine(a, this.attachmentsDir)}`),
    });
    // A create that throws started nothing, so the claim goes with the throw; a create that resolves names the
    // turn it guards, and `observe` releases it when that turn is no longer live.
    created.catch(() => this.turnAdmissions.delete(thread));
    const job = await created;
    if (job?.id) this.turnAdmissions.set(thread, { jobId: String(job.id), at: Date.now(), origin: origin || null });
    else this.turnAdmissions.delete(thread);
    // ONE MESSAGE, ONE TURN. The tail was built before the create and is appended here, after it: the turn really
    // exists, so the transcript cannot grow a message for a create that threw. Nothing else appends to this file.
    this.appendBoardTail(rec?.id, board.message);
    // The line carries the thread it was said on, not null: the journal is ONE combined list, and a message board
    // that attributes each line to an assistant needs the thread's owner. Null here meant every `said` line read
    // as Assistant #1's, including the turns of every other assistant.
    this.journalAdd("said", thread, origin?.reason ? `woken: ${origin.reason}` : clip(prompt, 120));
    // What the turn was handed, and what it was not — on the RECEIVER's thread, because that is where the
    // reader and the receiving assistant look for it. Same wording as a SPAWN's inheritance, same reason: an
    // assistant that meant to pass a file on has to be able to find out whether it arrived.
    if (inherited.length) {
      this.journalAdd(
        "attachments",
        thread,
        `inherited ${inherited.length} attachment${inherited.length === 1 ? "" : "s"} from the turn: ${inherited.map((a) => a.name).join(", ")}`,
      );
    }
    for (const a of refused) this.journalAdd("attachment-dropped", thread, droppedAttachmentLine(a, this.attachmentsDir));
    this.emit();
    return job;
  }

  // The queue's decisions - the budget class, the coalescing window, one batch per assistant, the sweep block
  // and the words a batch is said in - are ./assistant/wakes.js's. What stays here is the STATE they decide
  // from (`pendingWake`, `wakeTimer`, `wakes`, `forceSweepFor`), because `state()`, the reset route and every
  // harness read it off the instance.
  wake(reason, alertId = null, rule = null, opts = {}) {
    return wakeAssistant(this, reason, alertId, rule, opts);
  }

  async flushWake() {
    return flushWakes(this);
  }
  // Called from the job event stream: the end of one of the assistant's own turns is when its written
  // actions are carried out, and when a queued wake goes out.
  observe(evt) {
    if (!evt) return;
    // The admission claim on this thread goes only when ITS OWN turn ends. The event stream reports settled jobs
    // that are NOT the claim's as well: a late or duplicate settle for the PREVIOUS turn arrives after a newer
    // admission has already claimed the thread, and deleting on that event left the new turn unguarded - the
    // held-reply drain's say() then passed the door 43 ms behind a wake's, both panel-assistant-r3 turn 45
    // (4d890167 started 06:02:05.939, 3e0b0016 06:02:05.982, 2026-12-11). An UNNAMED claim (its create still in
    // flight) outlives every settled event for the same reason the store check cannot cover it: no event can name
    // it yet. A claim the store no longer holds is cleared by the next admission, so a missing event can delay a
    // later turn but cannot wedge the thread.
    if (evt.type === "job" && evt.job?.thread && !isLive(evt.job)) {
      const claim = this.turnAdmissions.get(evt.job.thread);
      if (claim?.jobId && claim.jobId === String(evt.job.id)) this.turnAdmissions.delete(evt.job.thread);
    }
    // A worker's run settling is the board's default news: the run that ends `done` with no watch on its thread
    // used to change only its row, so landed-ready work sat unlanded. Taken from the same event stream the cards
    // read, so nothing here can see more than the board shows (see `noteSettle` for the three guardrails).
    // A `failed` run is the `exited` rule's, and the event is its transition: `checkExit` fires at once when the
    // threshold is 0 and otherwise leaves it to the sentry, which measures the threshold from `endedAt`.
    if (evt.type === "job") {
      this.noteSettle(evt.job);
      if (evt.job?.status === "failed") this.checkExit(evt.job);
    }
    // The gateway build cannot deliver a clarify question — learned from a run's own stream rather than
    // from configuration (lib/clarify.js). Say it once in the journal: the board's agents will start
    // asking in prose, and a reader deserves the reason instead of a puzzle. The reader's own rules
    // still answer what they can; this only explains why no box appeared.
    if (evt.type === "job" && evt.job?.clarifyUnavailable && !this.clarifyNoted) {
      this.clarifyNoted = true;
      this.journalAdd(
        "clarify-unavailable",
        evt.job.thread || null,
        "this gateway build refuses the clarify tool — agents are told to ask in prose until it is upgraded (docs/clarify-over-the-runs-api.md)",
      );
    }
    // Every assistant's finished turn is harvested, and as ITS OWN turn: `applyActions` resolves `who` from the
    // job and judges the SPAWN/TO/NOTE lines at that assistant's settings, so #2's lines are carried out as #2's
    // and never read as #1's. A worker's run is not an assistant thread and is still never harvested.
    if (evt.type === "job" && this.isAssistantThread(evt.job?.thread) && !isLive(evt.job)) {
      // The harvest reads the turn and carries out what it wrote; it must never throw back into the store's
      // event stream, because the job that follows this one would then be the one nobody sees. A turn whose
      // actions could not be read at all says so in the journal rather than going quiet.
      try {
        void this.harvest(evt.job);
      } catch (err) {
        this.journalAdd("harvest-failed", evt.job.id, `this turn's actions were not read — ${reasonOf(err)}`);
      }
      // A turn of the assistant's own has just ended, so every COMPLETE chip ask THAT assistant was handed has
      // been read: the next press on that card is a new question rather than a duplicate of one nobody has looked
      // at yet. The ledger is keyed per assistant (`askAboutComplete`), and only the owner's turn clears its keys:
      // clearing the whole map here threw away an ask another assistant had been handed and had not read.
      const who = this.assistantIdForThread(evt.job.thread) || PRIMARY_ASSISTANT;
      for (const key of [...this.completeAsks.keys()]) {
        if (key.startsWith(`${who}|`)) this.completeAsks.delete(key);
      }
      void this.flushWake();
      this.emit();
    }
  }

}
