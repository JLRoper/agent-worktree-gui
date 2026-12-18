// THE JOB RECORD: the object a run starts under, built here instead of inside create().
//
// The design page (docs/reports/jobs-create-design-2026-11-28.html, section 7, on the campaign branch) named this
// as the one unit create() still had that can move alone: no await, no side effect, one read of the instance. That
// read - model: opts.model || this.modelFor(thread) || null - is per-instance state (modelFor resolves the
// thread's model on this Jobs instance), and a module cannot hold an instance, so it is resolved at the call site
// and handed in as `model`. Nothing else in the record touches `this`.
//
// The literal below keeps create()'s four-space indentation on purpose: the cut is a move, so 94 of the 95 lines
// are byte-identical to lib/jobs.js and the ninety-fifth differs only where the this-read was replaced by the
// `model` shorthand. Re-indenting would have made every line differ.
//
// What stays behind, in create() and in this file's callers: the admission checks above it (prompt, thread name,
// the one-worker-per-tree refusal, the disruption re-issue record), the sibling read, the session repair, and
// everything after it - `this.jobs.set(j.id, j)` is still create()'s line, one line below the call.
//
// NO CYCLE: this module imports nothing from lib/jobs.js. normaliseAttachments already lives in
// lib/hermes-runtime.js, so the move takes nothing back.
import { randomUUID } from "node:crypto";
import { normaliseAttachments } from "../hermes-runtime.js";
// The ONE title accessor (lib/tree-slug.js): a run's title is the queue row's own, trimmed. The brief body is never
// read for it, so a title cannot invert the instruction it labels.
import { rowTitle } from "../tree-slug.js";
// The run's wall-clock budget, read the ONE way every door reads it (lib/run-budget.js, queue row 915): a recorded
// budget is a whole positive number of seconds, or null when the card stated none.
import { budgetSeconds } from "../run-budget.js";

// The bag is create()'s locals the record reads, plus `model`, the one this-read hoisted out:
// opts, prompt, thread, siblings, sessionId, priorSession, lost, carrySteer, reissue, resume, reasoningEffort, model.
export function jobRecord({ opts, prompt, thread, siblings, sessionId, priorSession, lost, carrySteer, reissue, resume = null, reasoningEffort, model }) {
    const j = {
      id: randomUUID().slice(0, 8),
      thread,
      turn: siblings.length + 1,
      replyTo: siblings[0]?.id || null,
      reply: Boolean(opts.reply),
      // The board assistant's own turn. Marked here rather than inferred from the thread name at every reader:
      // the settle wake must never answer a wake with another wake (lib/assistant.js `isOwnRun`), and this is the
      // flag that says so — durable, because it survives the store and the restart.
      assistant: Boolean(opts.assistant),
      // WHICH assistant owns this run, when one started it (lib/assistant.js `startSpawn`). Absent for a run the reader
      // or a row's own button started -- absence is Assistant #1, the same way it owns every tree nobody moved.
      assistantId: opts.assistantId ? String(opts.assistantId) : null,
      // THE GATEWAY PROFILE THIS RUN IS SERVED BY (queue row 1027): `{profile, base, refused}`, filled by create()
      // right after this record exists - it is the one field that decides a request's URL and key. Null here rather
      // than a guessed "default", so a record that reached a reader before the resolver ran cannot claim a door.
      gateway: null,
      // A run that leaves NO SESSION behind (queue row 783): marked at its cut from the SPAWN line's EPHEMERAL word
      // (or a spec that states it), and read by `retireEphemeralSession` when the run settles. A strict boolean on
      // the record, so a line that said nothing and one that said no can never drift apart.
      ephemeral: opts.ephemeral === true,
      // THE QUEUE ROW this cut was written for, when a SPAWN named one. It is the key the landing cut files its turnover
      // branch under and the row whose tree this run occupies, so a later reader (and the queue's repair pass) can
      // answer "which row is this run" from the job store alone instead of parsing the prompt.
      queueRow: Number(opts.queueRow) > 0 ? Number(opts.queueRow) : null,
      existing: Boolean(opts.existing),
      // The reuse policy this card was cut under (lib/reuse-policy.js): `disruption` when it went into a tree whose
      // previous run the runs API called DEAD, with that run on the record; `recovery` (no commit of its own) or
      // `resume` (commits of its own) when it went into a dirty tree no live run holds, with the files the brief
      // names (queue rows 899 and 989). Absent for a fresh cut and for an ordinary SPAWN IN, so a card that did not
      // reuse anything carries none.
      reuse: reissue
        ? { case: reissue.case, tree: reissue.tree, prior: reissue.prior }
        : resume
          ? { case: resume.case || "resume", tree: resume.tree, prior: null }
          : null,
      // True when "existing" means the project's own checkout rather than a worktree: the same directory the
      // reader has open, with no branch of its own.
      baseCheckout: Boolean(opts.baseCheckout),
      // What the card shows. Normally the prompt itself; a wake started by a rule shows the one-line reason
      // while the run's input carries the digest and the instruction (see `opts.prompt` for both).
      prompt: opts.displayPrompt ? String(opts.displayPrompt) : prompt,
      // THE ROW'S TITLE, from the cut that carried it, and nothing else. A session title Hermes writes from the brief
      // body is never copied here (job 91b460ea: a brief that opened "Do not remove..." was labelled "Remove...").
      // Null for a run with no queue row, which is the honest answer.
      title: rowTitle({ title: opts.title }) || null,
      yolo: Boolean(opts.yolo),
      // What caused this turn, when it was not the reader: a subagent delivery the panel collected, say. Shown on the
      // turn head so a turn that answers children is not mistaken for the reader's own instruction.
      origin: opts.origin && typeof opts.origin === "object" ? opts.origin : null,
      model,
      reasoningEffort,
      status: "starting",
      runId: null,
      lines: [],
      // Files this agent produced for the reader (docs, scripts, keys) — not code it edited.
      artifacts: [],
      // Documents the reader attached to THIS turn. The gateway never sees a list: an attachment's
      // path rides inside the prompt text, because its runs API has no field for one. This is for the
      // card, so the turn can say what it was handed.
      attachments: normaliseAttachments(opts.attachments),
      worktree: opts.worktreeName || null,
      cwd: null,
      // The gateway session this turn posts to. Usually the thread itself; a repair on a thread whose session the
      // gateway lost opens a new one, and every turn after it continues THAT id (see `sessionFor`).
      sessionId,
      // Present only on the turn that had to replace a lost session: {from, to, why, runId}. The card draws its
      // `new session` chip from this, and it survives a restart with the rest of the card.
      sessionReplaced: lost ? { from: priorSession, to: sessionId, why: lost.why, runId: lost.runId || null } : null,
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      fatal: null,
      worktreePath: null,
      // The worktree that OWNS this agent: the tree it was started in ("existing") or the tree this
      // panel just made for it. null means homeless: it runs somewhere that is not one of our
      // worktrees, so it lives in the Agents panel instead of under a row.
      ownerPath: opts.ownerPath ? String(opts.ownerPath).replace(/\\/g, "/").replace(/\/+$/, "") : null,
      ownerPending: Boolean(opts.ownerPending),
      maxTurns: opts.maxTurns || null,
      budget: budgetSeconds(opts.budget),
      tokens: null,
      // Context / cache / latency readout; filled in from the gateway's `run.usage` events.
      stats: null,
      durationMs: null,
      error: null,
      // WHICH KIND OF FAILURE `error` is, when a cut failed before the run existed (lib/cut-refusal.js):
      // "refused" for a rule that said no with nothing cut, "worktree" for git or the disk failing to make the tree.
      // Null on every run that did not fail that way. Written HERE so every record carries the field, and persisted
      // with the rest of the card.
      errorKind: null,
      errorCode: null,
      // A steer the gateway handed back, held as an unsent draft for this thread. It is normally set on the
      // turn that ended holding it (`settle`), and CARRIED here by the reader-queued-input rule above when a
      // turn somebody else started takes the thread first: the card reads the hold off the newest turn.
      pendingSteer: carrySteer,
      // A turn the gateway refused with 429 is held here rather than failed (see RETRY_429_DEFAULTS):
      // `{attempt, attempts, waitMs, since, until, retryAfterMs, reason}` while it waits, null otherwise.
      waiting: null,
      timer: null,
      poller: null,
      ctrl: null,
      // The 120 ms clock the streaming paragraph is flushed on, and what the card's pulse reads.
      textTimer: null,
      // A live reasoning preview (gateway `reasoning.delta`): cumulative text for ONE growing 🧠
      // block, a stable `at`, a coalescing timer, and the last text emitted (dedupe). Never persisted
      // as a console line; the store poll replaces it wholesale when the turn completes.
      reasoningLive: null,
      reasoningAt: null,
      reasoningSent: null,
      reasoningTimer: null,
      eventCount: 0,
      lastSeq: null,
      inflight: [],
      // Every completed tool call's duration for this turn: `{tool, ms, call, at, error, id}`. Persisted with the
      // job so a slow call is findable from jobs.json instead of a fresh in-call investigation.
      toolTimings: [],
      // How many tool calls this turn has made, counted at the push site (lib/jobs.js noteToolDone) so it keeps
      // rising after `toolTimings` is trimmed to its cap. Starts at 0, which is the honest "no calls yet"; a record
      // restored from before this field existed carries no count at all, and the head falls back to the list.
      toolCallCount: 0,
      // THE TURN'S OWN CADENCE (queue row 1256): the last 32 gaps between a tool result and the next tool call, and
      // the last 16 parks (an approval or a clarify this run waited on a person for). Filled by lib/turn-latency.js at
      // the panel's own event sites. `gapFrom` and `parkOpen` are the LIVE half - the gap open now and the park open
      // now - and are deliberately NOT persisted: a clock reading that survived a restart would measure the panel's
      // downtime as a turn's silence.
      gapFrom: null,
      gapRecords: [],
      parkOpen: null,
      parkWaits: [],
      streaming: false,
    };
    return j;
}
