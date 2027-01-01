// The wake queue: what a set of wakes becomes, and the one turn a batch turns into.
//
// A wake is a REASON and a RULE, never a message. `wake(reason, alertId, rule)` decides whether this one may go
// out (that assistant's switch, the hour's budget for the sentry's sweeps), stamps it onto the instance's
// `pendingWake` and lets the coalescing timer take it from there. Four wakes in one minute are one thought, not
// four, so the queue is not a list of messages to send: it is a list of things to say ONCE, together, when the
// turn that is already running ends.
//
// The four fields the queue lives in stay on the Assistant - `pendingWake`, `wakeTimer`, `wakes` and
// `forceSweepFor` - because they are the state rather than the decision: `state()` ships the two counts,
// lib/assistant/reset.js drops one assistant's queued wakes and clears the one shared timer, and every harness
// that drives a wake reads them off the instance. What lives HERE is every decision the queue makes:
//
//   · the BUDGET CLASS. `SWEEP_WAKE_RULES` names the conditions the sentry POLLS for, and only those may be
//     refused by `maxWakesPerHour`. A rule the list does not name - a run settling, a worker asking a question,
//     a watch finishing, a restart, a reader's own press - is an EVENT: one fact, no second chance, and never
//     droppable (`isSweepWake`). A rule added later defaults to event for exactly that reason.
//   · the ONE-SHOT BUDGET EXCEPTION. A reset that drops an assistant's queued sweeps lets its next sweep through
//     even at the cap: the condition is still true or it is not, and the board is what re-raises it.
//     `reset.js` raises `forceSweepFor` and this module is the one place that spends it.
//   · the COALESCING WINDOW, 150 ms: long enough to collect one sentry pass (two watches on the same worker
//     finish in the same tick) and short enough that nobody waits for it.
//   · ONE BATCH PER ASSISTANT (`groupWakesByAssistant`). A batch is a turn of ONE thread, and the thread is
//     decided by the wake's own `assistantId`. A single batch for the whole board is how every wake once went to
//     Assistant #1 while a second assistant's trees settled in silence.
//   · the SPEND (`isSweepBatch`). Only a batch that is ALL sweeps spends the hour. An event is never refused, so
//     counting it would let a busy afternoon of settles and exits starve the sentry's own sweeps; a mixed batch
//     carries at least one event, which the budget may not refuse, so it does not spend either.
//   · the WORDS (`wakeText`): one instruction per rule in the batch rather than one per alert (four overdue
//     watches ask the same question), the per-rule hints `WAKE_HINTS` keeps, and the queue sweep's four checks
//     appended WHOLE rather than clipped into the hint - a 500-character hint that ended mid-sentence would leave
//     a turn with "running rows against..." and no rest.
//   · the HOST'S OWN GAP (`sleepGapOf`, `raiseSleepGapWake`, `noteHostSleep`). The loop-lag sampler already labels a
//     suspend `system-sleep` and writes it to a log file; nothing read that verdict, so a board that slept 4h 40m
//     was found by a person, three times in one week. The rule's threshold, its KIND gate (a suspend, never a clock
//     correction, a held loop or a descheduled process) and the words it files live here, so the classifier's
//     callback is one call and there is no second rule engine beside this one.
//
// The class keeps the two method names every caller uses - `wake` and `flushWake` - each a one-line delegation,
// and this module makes the same calls on the instance the class would have made itself: `wakeTarget`,
// `settingsFor`, `journalWakeRoute`, `assistantLive`, `say`, `journalAdd`. Same journal lines, same timer, same
// one turn per batch. It is the ./rules.js split read the other way round: rules.js owns what a LIST becomes,
// this owns what a QUEUE becomes.
//
// Nothing here reads a store, spawns a turn or talks HTTP.
import { PRIMARY_ASSISTANT } from "../assistants.js";
import { isLiveJobStatus } from "../live-status.js";
import { SLEEP_GAP_WAKE_MS, SWEEP_WAKE_RULES, WAKE_HINTS } from "./config.js";
import { clip, minutes } from "./read.js";

// The rule the queue sweep's wake is filed under. Named as a constant because three places mean this one sweep:
// the settle/idle rules that fire it (lib/assistant.js), the checklist below, and the digest gate that treats a
// sweep differently from an event.
export const QUEUE_SWEEP_RULE = "queuesweep";

// The five checks every queue-sweep wake carries, in the order the rows lay them down. A wake that only says
// "mind the queue" becomes a vibe - three different turns would do three different things - so the sweep hands
// over the same list every time: what to read first, then the three questions a row's STATE answers, then the one
// thing the sweep has to end with.
//
// The three checks exist because each state's word can lie. A `running` row with no job behind it is stale (the
// panel's own STALE flag is the same fact, but a stale row still needs a decision); a `queued` row whose work has
// already landed is a claim, not a fact, because a parallel worker routinely finishes the work without closing the
// row; and a `parked` row whose named blocker closed is waiting for nobody. The last line is what keeps a sweep
// honest: it ends in a start, or in the words "the queue is clean".
export const QUEUE_SWEEP_CHECKS = [
  "Sweep your queue now, in this order:",
  "1. Read the queue first - every open row, not only the one this wake names.",
  "2. Every RUNNING row: does /api/jobs hold a live job for its thread? A row with NO thread is not proven stale - look for a live job whose prompt carries the row id or whose thread slug matches the row's brief, and link it onto the row with a queue edit that sets thread and runId. Requeue it, or mark it done if its deliverable is already on main, only when nothing matches.",
  "3. Every QUEUED row: is its deliverable already on main? Parallel workers routinely finish a row's work without closing the row, so a queued row is a claim, not a fact. And a QUEUED row that already has a live job is linked to that job, never started a second time.",
  "4. Every PARKED row: is the row it names as its blocker done? If so unpark it to queued - a SPAWN naming a parked row is refused, so a row left parked is a row nothing starts.",
  "5. Every WAVE your rows belong to (the row's own `waveId`, lib/waves.js), the same rule the panel's own settle driver applies: once a card settles, start the next QUEUED card in that same wave while nothing of the wave is running - that is the wave progressing, not the auto switch, so it does not depend on `auto`. A wave that names no exit gate reads done when every card is closed (done, or abandoned for a reason a person wrote). Only then does that wave's `auto` decide the NEXT wave: on opens it and starts its first queued card, off surfaces it ('W1 done, W2 ready - press to open') and starts nothing, and a next wave that holds no cards is said plainly ('W2 has no members - file its tasks'), never skipped and never invented.",
  "Then start what can be started, or say plainly that the queue is clean.",
].join("\n");

// How long a wake waits for the rest of its sentry pass before the batch goes out. Short: it is a coalescing
// window, not a schedule - a wake already waited for the turn in front of it.
export const WAKE_COALESCE_MS = 150;

// How long a queue holding work may sit before the queue itself is the wake, in minutes. A sweep used to be
// armed only by a run SETTLING, and a settle is a door that opens only when something ends: an assistant holding
// a queued row with nothing of its own running could wait forever. `queueIdleMinutes` is the reader's window for
// the same look (its idle failsafe), and this is the floor under it, so switching that failsafe off cannot leave
// a queue with no clock at all.
export const QUEUE_CADENCE_MINUTES = 30;

/** Whether this rule is one of the sentry's SWEEPS, and so the only class the hour's budget may refuse. */
export function isSweepWake(rule) {
  return Boolean(rule) && SWEEP_WAKE_RULES.has(rule);
}

/**
 * The queue split into one batch per assistant, in arrival order. A batch is a turn of ONE thread, so the thread
 * is decided here: the entry's own `assistantId`, and #1 when a caller named nobody. The map is keyed by id and
 * keeps first-seen order, so two assistants' batches go out in the order their first wake arrived.
 *
 * @returns {Map<string, object[]>}
 */
export function groupWakesByAssistant(pending = []) {
  const byAssistant = new Map();
  for (const w of Array.isArray(pending) ? pending : []) {
    const who = String(w.assistantId || "").trim() || PRIMARY_ASSISTANT;
    if (!byAssistant.has(who)) byAssistant.set(who, []);
    byAssistant.get(who).push(w);
  }
  return byAssistant;
}

/** Whether a whole batch is the sentry's own sweeps - the one class that spends the hour's budget. */
export function isSweepBatch(batch = []) {
  const list = Array.isArray(batch) ? batch : [];
  return list.length > 0 && list.every((b) => isSweepWake(b.rule));
}

/** The rules a batch names, deduplicated in order: four overdue watches ask the same question. */
export function wakeRules(batch = []) {
  const list = Array.isArray(batch) ? batch : [];
  return [...new Set(list.map((b) => b.rule).filter(Boolean))];
}

/**
 * The hint a batch carries: one line per rule it names, joined and clipped. `WAKE_HINTS` is the vocabulary
 * (lib/assistant/config.js), and a rule with no hint is simply not described - the reason lines still say what
 * happened.
 */
export function wakeHint(rules = []) {
  const list = Array.isArray(rules) ? rules : [];
  return clip(
    list
      .map((r) => WAKE_HINTS[r])
      .filter(Boolean)
      .join(" "),
    500,
  );
}

/**
 * The words one batch is said in: the count, one line per reason, then the hint (or "say what you make of it")
 * and the TO line that lets an assistant answer a worker that asked something. The queue sweep's checklist is
 * appended WHOLE, under its own blank line, and only for a batch that names it.
 */
export function wakeText(batch = []) {
  const list = Array.isArray(batch) ? batch : [];
  const rules = wakeRules(list);
  const hint = wakeHint(rules);
  const sweepBlock = rules.includes(QUEUE_SWEEP_RULE) ? `\n\n${QUEUE_SWEEP_CHECKS}` : "";
  return (
    `${list.length === 1 ? "One thing on the board needs a look:" : `${list.length} things on the board need a look:`}\n` +
    list.map((b) => `- ${b.reason}`).join("\n") +
    `\n\n${hint ? `${hint} ` : "Say what you make of it. "}If a worker asked something and the answer is in your rules or notes, draft it with TO <thread>: <text>.${sweepBlock}`
  );
}

// ---- the HOST's own gap -----------------------------------------------------------------------
//
// A wake is for something that HAPPENED. A host suspend is the one event the board could never report, because the
// only code that sees it is the loop-lag sampler, and the sampler wrote it to a log file: on 2026-12-28 the panel's
// own line said `event loop pause classified system-sleep: wall 16820665ms ... cpu 0%, activity idle` at 13:00:58
// and every rule was silent until a person noticed the board had been dark since 08:18. The gap is not a stalled
// turn (row 1569's clock covers a call in flight) and not a slow tick: it is the PROCESS not running, so no rule
// could have evaluated it from inside.
//
// The classifier hands its evidence to `noteHostSleep` at the moment it resumes, and the wake travels the one path
// every other rule uses (`fired` -> `wake` -> the coalescing batch). Nothing here samples anything.

/** The rule a host suspend is filed under. */
export const SLEEP_GAP_RULE = "sleepgap";

/** One duration in the board's own words, with the seconds kept: `minutes` rounds to the minute for a glance, and a
 *  sleep is exactly the case where the exact number is the evidence. */
export function gapText(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0));
  return `${minutes(value)} (${Math.round(value / 1000)}s)`;
}

/**
 * What one `onPause` evidence is worth to the board: null when it is not a suspend above the threshold, otherwise
 * the fact the wake is written from.
 *
 * THE KIND IS THE GATE, not the length. A long gap is four different things and only one of them is the host
 * sleeping: `clock-jump` (the wall clock was corrected under us), `loop-pause` (our own synchronous work held the
 * loop), `descheduled` (the machine was busy and gave the process no CPU) and `system-sleep` (no CPU, activity idle,
 * both clocks advanced together). Calling a clock correction "the host slept" would also name a duration the host
 * never spent, and calling a held loop a suspend would point the next turn at the wrong evidence entirely.
 */
export function sleepGapOf(evidence, { thresholdMs = SLEEP_GAP_WAKE_MS } = {}) {
  if (!evidence || evidence.kind !== "system-sleep") return null;
  const wallMs = Math.max(0, Number(evidence.wallMs ?? evidence.ms) || 0);
  if (!(wallMs >= Math.max(0, Number(thresholdMs) || 0))) return null;
  const at = Math.max(0, Number(evidence.at) || 0);
  return {
    wallMs,
    monoMs: Math.max(0, Number(evidence.monoMs) || 0),
    // When the host stopped: the resume stamp less the gap it measured. The wake is filed against this, so the same
    // suspend seen twice is one subject and two different suspends are two.
    startAt: Math.max(0, at - wallMs),
    at,
    cpuMs: Math.max(0, Number(evidence.cpuMs) || 0),
    cpuPct: Math.max(0, Math.round(Number(evidence.cpuPct) || 0)),
    uptimeSeconds: Math.max(0, Math.round(Number(evidence.uptimeSeconds) || 0)),
    activity: String(evidence.activity || "idle"),
    subject: new Date(Math.max(0, at - wallMs)).toISOString(),
  };
}

/** How many queue sweeps the gap swallowed: the cadence is in minutes and 0 is the timer switched off. */
function sweepsAcross(fact, queueIdleMinutes) {
  const every = Number(queueIdleMinutes) || 0;
  return every > 0 ? Math.max(0, Math.floor(fact.wallMs / (every * 60_000))) : 0;
}

/** Watches whose deadline fell inside the gap and so were never looked at while it ran. */
function watchesDueAcross(assistant, fact) {
  const list = Array.isArray(assistant?.watches) ? assistant.watches : [];
  let due = 0;
  for (const w of list) {
    if (!w || w.state === "done" || !Number(w.minutes)) continue;
    const deadline = (Date.parse(w.at || 0) || 0) + Number(w.minutes) * 60_000;
    if (deadline > fact.startAt && deadline <= fact.at) due += 1;
  }
  return due;
}

/** The runs that were live when the host stopped. They were not read, and they were not failed either. */
function liveRunsUnread(assistant) {
  try {
    const list = typeof assistant?.jobs?.list === "function" ? assistant.jobs.list() : [];
    return (Array.isArray(list) ? list : []).filter((j) => isLiveJobStatus(j?.status)).length;
  } catch {
    return 0;
  }
}

/**
 * Raise the board's sleep-gap wake from one classifier verdict.
 *
 * It answers with what it decided, because a caller that cannot see the board (the sampler) should still be able to
 * journal a refusal: `raised` is true only when a card was written. The rule's LEVEL is read by `fired` from the
 * assistant's own table, so a reader who sets `sleepgap` to `alert` or `log` gets a card or a journal line and no
 * turn - the rule stays a rule.
 */
export function raiseSleepGapWake(assistant, evidence, { thresholdMs = SLEEP_GAP_WAKE_MS } = {}) {
  const fact = sleepGapOf(evidence, { thresholdMs });
  if (!fact) {
    return {
      raised: false,
      reason:
        evidence?.kind === "system-sleep"
          ? `a suspend of ${Math.round((Number(evidence.wallMs ?? evidence.ms) || 0) / 1000)}s is below the ${Math.round(Number(thresholdMs) / 1000)}s threshold`
          : `not a system-sleep pause (${evidence?.kind || "none"})`,
    };
  }
  if (!assistant || typeof assistant.fired !== "function") return { raised: false, reason: "no assistant to tell" };
  const settings = typeof assistant.settingsFor === "function" ? assistant.settingsFor(PRIMARY_ASSISTANT) : {};
  const passSeconds = Math.max(2, Number(settings.seconds) || 5);
  const passes = Math.max(0, Math.floor(fact.wallMs / (passSeconds * 1000)));
  const sweeps = sweepsAcross(fact, settings.queueIdleMinutes);
  const watches = watchesDueAcross(assistant, fact);
  const runs = liveRunsUnread(assistant);
  // What did not run, in the order a reader would ask about it. Omitted when there was nothing to say, never
  // invented: a gap with an empty board says so by saying nothing here.
  const missed = [];
  if (watches) missed.push(`${watches} watch deadline${watches === 1 ? "" : "s"} passed unread`);
  if (sweeps) missed.push(`the ${Number(settings.queueIdleMinutes)}m queue sweep came due ${sweeps} time${sweeps === 1 ? "" : "s"} and ran none`);
  if (runs) missed.push(`${runs} live run${runs === 1 ? "" : "s"} went unread`);
  const resumeAt = new Date(fact.at).toISOString().slice(0, 19);
  const detail =
    `the panel's loop-lag sampler came back at ${resumeAt}Z from a ${gapText(fact.wallMs)} wall gap it classified ` +
    `system-sleep: the monotonic clock advanced ${gapText(fact.monoMs)} with it, the process spent ` +
    `${Math.round(fact.cpuMs)} ms of CPU (${fact.cpuPct}%) and the activity breadcrumb read ${fact.activity}. Both ` +
    `clocks advancing together with no CPU is the HOST suspended, not this panel blocking and not a slow tick: a ` +
    `held loop burns CPU and a clock correction moves the wall clock alone. Across the gap the ${passSeconds}s sentry ` +
    `made none of its ${passes} due passes, so no rule was evaluated${missed.length ? `: ${missed.join(", ")}` : ""}. ` +
    `The turns were frozen with the host, not failed, and the first pass back reads them again.`;
  const alert = assistant.fired(SLEEP_GAP_RULE, fact.subject, {
    title: `the host slept ${minutes(fact.wallMs)}, so the board was dark across it`,
    detail,
    evidence: [
      { label: "wall gap", value: `${Math.round(fact.wallMs)} ms` },
      { label: "monotonic", value: `${Math.round(fact.monoMs)} ms` },
      { label: "cpu", value: `${Math.round(fact.cpuMs)} ms (${fact.cpuPct}%)` },
      { label: "activity", value: fact.activity },
      { label: "sentry passes missed", value: String(passes) },
      { label: "uptime at resume", value: `${fact.uptimeSeconds}s` },
    ],
    severity: "warn",
  });
  return { raised: Boolean(alert), alertId: alert?.id || null, wallMs: fact.wallMs, monoMs: fact.monoMs, passes, sweeps, watches, runs };
}

// The board the classifier's callback reports to. The sampler starts before the Assistant exists (server.js builds
// it at the top of the boot and the board further down), so the assistant is BOUND here once the board is built: a
// tick before that is the log line it always was, and a restart binds again on the next boot.
let sleepGapBoard = null;

/** Point the host-sleep path at the assistant whose board a suspend is news to. Answers what it bound. */
export function bindSleepGapWake(assistant) {
  sleepGapBoard = assistant && typeof assistant.fired === "function" ? assistant : null;
  return sleepGapBoard;
}

/**
 * The classifier's door: `onPause` calls this and nothing else, so the sampler keeps no rule of its own.
 *
 * A failure here must not take the sampler down (it would lose every later pause as well), so it is caught and put
 * in the journal: a wake that could not be filed is still a fact the board should be able to find.
 */
export function noteHostSleep(evidence, opts = {}) {
  if (!sleepGapBoard) return { raised: false, reason: "no assistant bound yet" };
  try {
    return raiseSleepGapWake(sleepGapBoard, evidence, opts);
  } catch (err) {
    try {
      sleepGapBoard.journalAdd("wake-failed", null, `sleepgap: ${String((err && err.message) || err)}`);
    } catch {
      /* nothing left to say it with */
    }
    return { raised: false, reason: String((err && err.message) || err) };
  }
}

// ---- the doors the Assistant's methods delegate to ---------------------------------------------

/**
 * `Assistant#wake`. A wake is coalesced: while a turn is live the reasons queue up, and when it ends they go as
 * one message. Four wakes in one minute is one thought, not four.
 *
 * It answers with what the queue decided. Every existing caller is fire-and-forget and ignores it; the one caller
 * that cannot is a press the reader can see (the COMPLETE chip), because a refusal has to reach the card as a
 * verdict rather than as a pill claiming an ask that never left the panel.
 */
/** Mutable hourly sweep wake list for one assistant, backed by `assistant.wakesByAssistant` when present. */
export function wakesFor(assistant, who = PRIMARY_ASSISTANT) {
  const id = String(who || PRIMARY_ASSISTANT);
  if (assistant?.wakesByAssistant instanceof Map) {
    let list = assistant.wakesByAssistant.get(id);
    if (!list) {
      list = [];
      assistant.wakesByAssistant.set(id, list);
    }
    return list;
  }
  if (!Array.isArray(assistant.wakes)) assistant.wakes = [];
  return assistant.wakes;
}

/** Replace one assistant's hourly sweep wake list, scoped to `assistant.wakesByAssistant` when present. */
export function setWakesFor(assistant, who = PRIMARY_ASSISTANT, list = []) {
  const id = String(who || PRIMARY_ASSISTANT);
  if (assistant?.wakesByAssistant instanceof Map) {
    assistant.wakesByAssistant.set(id, list);
    return list;
  }
  assistant.wakes = list;
  return list;
}

export function wakeAssistant(assistant, reason, alertId = null, rule = null, { force = false, assistantId = null, exact = false } = {}) {
  // WHICH assistant hears this is THE LADDER's answer (`wakeTarget`), not the caller's word taken on trust. A
  // caller that knows names who it MEANS - the tree's owner, the run's assistant - and the owner keeps the wake
  // whenever its own last run is not failed. But a wake addressed to a failed assistant used to be accepted here
  // and then die at the door, so the roster is walked from #1 upward for the first assistant whose last run is not
  // failed; every assistant failed means the intended one keeps it anyway, with the journal saying nobody was
  // healthy. Its own switch and its own budget are read, not #1's: a wake is a turn of THAT thread.
  //
  // `exact` is the one exception, and only the cadence uses it: a standing wake belongs to the JOB that carries
  // the interval, so the director's twenty-minute pass must not be walked onto #1 because the director's last
  // turn failed. The route is still journalled (with nobody skipped), so the delivery is as visible as any other.
  const asked = String(assistantId || "").trim();
  const route =
    exact && asked
      ? { who: asked, asked, chosen: true, fallback: false, skipped: [], failed: [], health: [{ id: asked, name: assistant.assistantRecord(asked)?.name || asked }] }
      : assistant.wakeTarget(assistantId);
  const who = route.who;
  const s = assistant.settingsFor(who);
  if (!s.enabled) return { queued: false, refused: "disabled", assistantId: who };
  const cut = Date.now() - 3600_000;
  const list = setWakesFor(assistant, who, wakesFor(assistant, who).filter((t) => t > cut));
  // The budget is for the sentry's SWEEPS - the conditions it polls for (quiet, loop, leftover, child, ...) - and
  // never for an EVENT: a run settling or exiting, a worker parking on an approval or asking a question, a watch
  // finishing, a restart, or a reader's own press. An event is a single fact with no second chance, and a busy hour
  // used to drop it (`rate limit reached (6/h)` - settles and exits among the casualties). `rule` is the class:
  // `SWEEP_WAKE_RULES` lists the sweeps, so a rule added later defaults to event and cannot silently become
  // droppable. `force` stays for a caller that must outrank even a sweep's budget.
  const isSweep = isSweepWake(rule);
  // A reset just dropped this assistant's queued sweeps, so the first one after it is allowed through even at the
  // hourly cap: the condition is still true or it is not, and the board is what re-raises it.
  const forcedSweep = isSweep && assistant.forceSweepFor.has(who);
  if (!force && !forcedSweep && isSweep && list.length >= s.maxWakesPerHour) {
    assistant.journalAdd("wake-suppressed", null, `rate limit reached (${s.maxWakesPerHour}/h): ${reason}`);
    return { queued: false, refused: "budget", limit: s.maxWakesPerHour, assistantId: who };
  }
  if (forcedSweep) assistant.forceSweepFor.delete(who);
  assistant.pendingWake.push({ reason, alertId, rule, assistantId: who, at: Date.now() });
  // One line per ROUTED wake: who took it and which assistants were passed over as failed, with each reason. A
  // refused wake (switched off, budget) is not routed, so it does not write one.
  assistant.journalWakeRoute(route, assistant.threadOf(who));
  // Wakes fired by one sentry pass are one thought: two watches on the same worker finish in the same tick, and
  // two assistant turns answering that one event is noise. 150 ms is long enough to collect the pass and short
  // enough that nobody waits for it.
  if (assistant.wakeTimer) return { queued: true, pending: assistant.pendingWake.length, coalesced: true };
  assistant.wakeTimer = setTimeout(() => {
    assistant.wakeTimer = null;
    void assistant.flushWake();
  }, WAKE_COALESCE_MS);
  assistant.wakeTimer.unref?.();
  return { queued: true, pending: assistant.pendingWake.length, coalesced: false };
}

/**
 * `Assistant#flushWake`. One batch per assistant, each said on its own thread:
 *
 *   - a turn already live on that assistant's thread is this batch's predecessor; the batch is left queued for
 *     that turn's end to flush, because a second run on one thread is the defect this check prevents. The other
 *     assistants' batches still go - one assistant being busy is not the board's answer;
 *   - only an all-sweep batch spends the hour (see `isSweepBatch`);
 *   - the text is `wakeText`, so the words are the queue's and not this function's.
 */
export async function flushWakes(assistant) {
  if (!assistant.pendingWake.length) return;
  // One batch PER ASSISTANT, and the thread is decided here (`groupWakesByAssistant`).
  const byAssistant = groupWakesByAssistant(assistant.pendingWake.splice(0));
  for (const [who, batch] of byAssistant) {
    // A turn already running on that thread is this wake's predecessor: leaving the batch queued lets the END of
    // that turn flush it, and a second run on one thread is the defect this check exists to prevent. The other
    // assistants' batches are still flushed -- one assistant being busy is not the board's answer.
    //
    // A turn parked on a PERSON counts as running here, and that is the point of the hold: a `clarify` question or
    // an approval keeps its run live (status `running`, `waiting_for_approval`, or `isLive`'s approval field) while
    // the gateway waits, so a wake that arrives during the wait lands back in `pendingWake` - HELD, not dropped and
    // not started. It is released by the answer: the answered turn goes on to its own end, and that end is what
    // calls this again. The answer can change what the wake should do, so sending it beside the parked turn would
    // be a second run acting on the board before the reader's word was in.
    if (assistant.assistantLive(who)) {
      assistant.pendingWake.push(...batch);
      continue;
    }
    // Only a SWEEP spends the hour's budget. An event is never refused, so counting it would let a busy afternoon of
    // settles and exits starve the sentry's own sweeps for the rest of the hour. A batch is one class or the other:
    // a mixed batch carries at least one event, which the budget may not refuse, so it does not spend either.
    if (isSweepBatch(batch)) wakesFor(assistant, who).push(Date.now());
    // One instruction per rule in the batch, not one per alert: four overdue watches ask the same question.
    const text = wakeText(batch);
    try {
      await assistant.say(text, {
        // `event` is the wake's class, handed to the turn so a digest gate can treat an event differently from a
        // sweep: an event turn always sees the board, a sweep may wait its turn.
        origin: { kind: "assistant-wake", event: !isSweepBatch(batch), reason: clip(batch.map((b) => b.reason).join(" · "), 300), alerts: batch.map((b) => b.alertId).filter(Boolean) },
        display: `watch: ${clip(batch[0].reason, 160)}`,
        // The wake is a turn of THIS assistant's thread: its preamble, its queue digest and its settings, not #1's.
        assistantId: who,
      });
    } catch (err) {
      // A refusal by the ADMISSION claim means the same thing the `assistantLive` check above means, only one
      // instant later: a turn is in flight (or being created right now). The batch is not lost - it goes back
      // to the queue, and that turn's end flushes it, exactly as a wake that met a live turn is held.
      if (err?.code === "thread_busy") {
        assistant.pendingWake.push(...batch);
        continue;
      }
      assistant.journalAdd("wake-failed", null, String((err && err.message) || err));
    }
  }
}
