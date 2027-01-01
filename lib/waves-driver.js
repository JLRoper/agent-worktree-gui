// THE WAVE DRIVER: one advance per settle, and no clock of its own.
//
// A wave is an ordered group of task cards (lib/waves.js). The fold derives its state on every read, and the auto
// switch opens the NEXT wave on a read - but a read has never started anything, so a wave whose cards were all done sat
// `ready` until a person pressed the next card by hand. That is the reader's report this module answers.
//
// THE PRECEDENT IS `advancePipelineTree` (lib/assistant.js): the panel's settle path is the ONLY clock, one advance
// answers ONE settle, and the decision is written on the record that was read, so a replayed settle, a restart or a
// second pass over the same record starts nothing twice. There is no scheduler, no ticker and no second poller here.
// The job store (lib/jobs.js) fires `onTurnSettled` from its one `settle`, server.js hands the settle to this module,
// and this module is done until the next settle.
//
// THE SECOND ENTRY POINT ANSWERS THE CASE THE SETTLE CANNOT (queue row 1795): a wave can close with NO settle naming
// its last card. A card whose run had already ended and whose pull request merged afterwards is closed by the panel's
// own eager completion on a queue sweep; nothing then crosses into the next wave, the next read opens it, and the
// open started nothing while the panel said the wave had opened. `advanceOpened` is that crossing, and it is still
// not a clock of its own: the panel's tick calls it when its queue sweep WROTE, which is exactly the moment a card
// closed outside a settle. It reads the same lane, names the one card the read already chose (`autoOpen.start`),
// applies the same `startable` refusals, and starts through the same `memberStartSpec` + `Assistant#startSpawn` the
// press uses. A card it starts carries an `opened` stamp, so a second pass starts nothing twice.
//
// THE THREE CASES, and the one rule behind all of them (the wave's own cards are the evidence):
//
//   1. CLOSING ON MEMBERSHIP. A wave that names no exit gate closes when every member is closed - done, or abandoned
//      for a named reason (lib/waves.js deriveWaveState). A gate nobody authored is never required.
//   2. THE WAVE PROGRESSING. A wave that is already open (a switch opened it, or a member has left `queued`) and still
//      holds a queued member starts that member once nothing of the wave is running. This is the WAVE PROGRESSING, not
//      the auto switch, so it does not depend on `auto` at all.
//   3. CROSSING INTO THE NEXT WAVE is the auto switch's decision, and only when the wave reads done. Auto on opens the
//      next wave and starts its first queued member; auto off writes the sentence a person acts on ("W1 done, W2 ready
//      - press to open") and starts nothing; a next wave with no cards is said plainly ("W2 has no members - file its
//      tasks") and is never skipped silently or invented.
//
// WHAT IS NEVER STARTED: a member whose row is not `queued`, a member carrying a failed attempt (a person retries a
// failed card; an unattended driver does not), a member whose pipeline the pipeline driver owns, a card that names no
// tree, and a tree a live run holds. A refused start is written on the card with its reason, not swallowed.
//
// THE SECOND CALLER: A PERSON'S PRESS. The sentence a read owes a person ("W1 done, W2 ready - press to open") is a
// button, and its press posts the one route that opens a wave. `planWaveOpen` is that press's decision, and it is in
// this module because it must be the SAME decision: the same read must owe the sentence, the same wave state must be
// ready, the same first queued member must be named, and the same `startable` refusals apply. The one difference is
// the one the paragraph above states: a card with a failed attempt is a person's retry, so a person's press may start
// it. The route performs the plan with `memberStartSpec`, the one spec builder the settle path uses too.
//
// THE RECORD IS THE CARD THE SETTLE NAMED. Its `waveAdvance` (lib/assistant/queue.js) holds the settle's own key, so
// the replay test is an exact match on that key and nothing else. The stamp is evidence, never state: the wave's state
// is still derived on every read, and no read believes the stamp.
import { currentThread, normAbandoned, normRunId, readQueueFile, waveAdvanceOf } from "./assistant/queue.js";
import { liveJobsInTree } from "./jobs.js";
import { waveFileExistsPaths, waveLane } from "./waves.js";
import { planSettleNote } from "./initiative-settle-note.js";

// A settle whose run ended badly. The row's own write is the authority (a failed run requeues it with `attempts + 1`),
// and this set is only the second reading of the same fact for a job store that answers a status before the sweep has
// folded the row.
const SETTLE_FAILED = new Set(["failed", "error", "cancelled", "canceled", "stopped", "exited", "interrupted", "timeout"]);

/** The key a stamp is compared on: the run the settle names, its job id, or (last) its thread. Clipped like the field. */
export function settleKey(settle = {}) {
  const key = normRunId(settle?.runId) || normRunId(settle?.job) || String(settle?.thread || "").trim();
  return key ? String(key).slice(0, 120) : null;
}

/**
 * The card a settle names: the row whose `runId` is the settled run, else the row whose CURRENT thread is the settled
 * thread. An older thread in `threads` is not a match - a row that has moved on belongs to its new run, and a late
 * settle of the attempt it left must not drive it.
 * @returns {{assistantId: string, task: object}|null}
 */
export function settleCard(rows = [], settle = {}) {
  const run = normRunId(settle?.runId) || normRunId(settle?.job);
  const thread = String(settle?.thread || "").trim();
  const list = Array.isArray(rows) ? rows : [];
  if (run) {
    const hit = list.find((r) => normRunId(r?.task?.runId) === run);
    if (hit) return hit;
  }
  if (thread) {
    const hit = list.find((r) => currentThread(r?.task) === thread);
    if (hit) return hit;
  }
  return null;
}

const labelOf = (view) => {
  const position = Number(view && view.position);
  if (Number.isFinite(position) && position > 0) return `W${position}`;
  return String((view && view.id) || "") || "this wave";
};

const memberId = (member) => (Number(member?.id) > 0 ? Number(member.id) : null);

// The one spelling of a tree path a member and its queue row are matched on: separators normalised, no trailing
// slash, case folded. A wave's member carries the row's own path, so this is a comparison and not a resolution.
const normTree = (value) => String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * Can this member be started? The refusals are the ones the panel already makes, in the order a reader would meet
 * them, and every one of them is a sentence the card keeps.
 *
 * `byHand` is the one difference between the two callers: the settle driver never retries a card carrying a failed
 * attempt (that is a person's decision), and a person pressing the wave's own sentence IS that person, so the press
 * may retry it. Every other refusal - a card that is not queued, a pipeline's card, a card with no tree, a tree a live
 * run holds - is the same for both.
 * @returns {{ok: true}|{ok: false, why: string}}
 */
function startable(row, { liveFor = () => null, byHand = false } = {}) {
  const task = row?.task || null;
  if (!task) return { ok: false, code: "no-row", why: "the card could not be read from its queue" };
  if (task.state !== "queued") return { ok: false, code: "not-queued", why: `#${task.id} reads ${task.state}, not queued` };
  if (!byHand && Number(task.attempts) > 0) {
    return { ok: false, code: "failed-attempt", why: `#${task.id} names ${Number(task.attempts)} failed attempt${Number(task.attempts) === 1 ? "" : "s"}: a failed card is a person's retry, not the driver's` };
  }
  const pipeline = String(task.pipelineRun?.pipeline || "").trim();
  if (pipeline) {
    const stage = String(task.pipelineRun?.stage || "").trim();
    return { ok: false, code: "pipeline", why: `#${task.id} carries pipeline ${pipeline}${stage ? ` at ${stage}` : ""}: the pipeline driver starts it, not this one` };
  }
  const tree = String(task.worktree || "").trim();
  if (!tree) return { ok: false, code: "no-tree", why: `#${task.id} names no tree, so there is nowhere to start it` };
  const held = liveFor(tree);
  if (held) {
    const holder = String(held.thread || held.id || "").trim();
    return { ok: false, code: "tree-held", why: `#${task.id}'s tree ${tree} is held by ${holder || "a live run"} - nothing is started in a tree a live run holds` };
  }
  return { ok: true, code: "start", why: "" };
}

/** The first queued member, in the order the wave's own member list arrived (the queue's order). */
function firstQueued(wave) {
  return (wave?.members || []).find((m) => m.state === "queued") || null;
}

/**
 * Decide one settle, purely. No store, no clock, no start: a plan a caller can assert on and then perform.
 *
 * @param {object} args
 * @param {object} args.lane        one initiative's fold (lib/waves.js `waveLane`), evidence included
 * @param {Array}  args.rows        [{assistantId, task}] every assistant's queued cards, in queue order
 * @param {object} args.settle      {job, runId, thread, tree, status} - what the job store saw end
 * @param {number} args.now         milliseconds; the stamp's clock
 * @param {function} args.liveFor   (tree) => the live job in it, or null
 * @param {string} args.by          who the stamp names
 * @returns {{at: string, key: string|null, card: object|null, waveId: string|null, action: string|null,
 *            stamp: object|null, start: {assistantId: string, task: object}|null, notes: Array<{code: string, why: string}>}}
 */
export function planWaveAdvance({ lane, rows = [], settle = {}, now = Date.now(), liveFor = () => null, by = "panel" } = {}) {
  const at = new Date(Number(now) || Date.now()).toISOString();
  const key = settleKey(settle);
  const notes = [];
  const byKey = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.task) byKey.set(`${Number(row.task.id)}@${normTree(row.task.worktree)}`, row);
  }
  const plan = (extra = {}) => ({ at, key, card: null, waveId: null, action: null, stamp: null, start: null, notes, ...extra });
  const card = settleCard(rows, settle);
  if (!card) {
    notes.push({ code: "no-card", why: `no queue row names the settle ${key || "(no key)"}: no wave is driven` });
    return plan();
  }
  const cardRef = { assistantId: card.assistantId, id: Number(card.task.id) };
  const waveId = String(card.task.waveId || "").trim() || null;
  if (!waveId) {
    notes.push({ code: "no-wave", why: `#${card.task.id} names no wave: the settle drives nothing` });
    return plan({ card: cardRef });
  }
  const waves = Array.isArray(lane?.waves) ? lane.waves : [];
  const index = waves.findIndex((w) => String(w.id) === waveId);
  const wave = index >= 0 ? waves[index] : null;
  if (!wave) {
    notes.push({ code: "wave-missing", why: `#${card.task.id} names wave ${waveId}, which the initiative no longer holds: nothing is driven` });
    return plan({ card: cardRef, waveId });
  }
  // A decided settle's record. `onWave` is the wave the decision LANDED on: the settled card's own wave for a start
  // that kept this wave moving, and the NEXT wave for an open, a surface or an empty hand-off. A stamp that named the
  // previous wave beside a task in the next one would read as a card in the wrong wave.
  const stamp = (action, task, why, onWave = waveId) => ({ at, by, wave: onWave, job: key, action, task: task ?? null, why });
  // THE REPLAY TEST. The card keeps the settle it answered; an exact match on the key is an answered settle, and an
  // answered settle starts nothing - not the member it started, and not the one after it.
  const prior = waveAdvanceOf(card.task);
  if (prior && key && prior.job === key) {
    notes.push({ code: "replay", why: `this settle was already answered on #${card.task.id} (${prior.action}): nothing is started twice` });
    return plan({ card: cardRef, waveId });
  }
  const failed = SETTLE_FAILED.has(String(settle?.status || "").toLowerCase()) || (card.task.state === "queued" && Number(card.task.attempts) > 0);
  if (failed) {
    const why = `the run for #${card.task.id} ended ${String(settle?.status || "without a landing")}, so the card reads ${card.task.state} with ${Number(card.task.attempts) || 0} attempt${Number(card.task.attempts) === 1 ? "" : "s"}: nothing is started from a failed settle`;
    notes.push({ code: "settle-failed", why });
    return plan({ card: cardRef, waveId, action: "refused", stamp: stamp("refused", null, why) });
  }
  const members = Array.isArray(wave.members) ? wave.members : [];
  const running = members.filter((m) => m.state === "running");
  const rowForMember = (member) => byKey.get(`${Number(member?.id)}@${normTree(member?.worktree)}`) || null;

  // CASE 1 AND CASE 3: the wave reads done. How it got there (membership or a met gate) is the fold's answer; what
  // happens next is the switch's.
  if (wave.state === "done") {
    const baseWhy = String(wave.stateWhy || `${labelOf(wave)} reads done`);
    const next = waves[index + 1] || null;
    if (!next) {
      return plan({ card: cardRef, waveId, action: "done", stamp: stamp("done", null, `${baseWhy}; it is the last wave in the initiative`) });
    }
    const here = labelOf(wave);
    const there = labelOf(next);
    if (next.state === "empty") {
      const why = `${here} done, ${there} has no members - file its tasks`;
      notes.push({ code: "next-empty", why });
      return plan({ card: cardRef, waveId: next.id, action: "empty", stamp: stamp("empty", null, why, next.id) });
    }
    if (next.state === "running" || next.state === "done" || next.state === "abandoned") {
      return plan({ card: cardRef, waveId, action: "done", stamp: stamp("done", null, `${baseWhy}; ${there} already reads ${next.state}`) });
    }
    if (wave.auto !== true) {
      // AUTO OFF: the same derived state, the sentence a person acts on, and nothing started. The surface is the fold's
      // own words for this read (lib/waves.js waveAutoOpens), so it cannot disagree with the state drawn beside it.
      const why = String(next.autoOpen?.surface || `${here} done, ${there} ${next.state} - press to open`);
      notes.push({ code: "next-waiting", why });
      return plan({ card: cardRef, waveId: next.id, action: "surfaced", stamp: stamp("surfaced", null, why, next.id) });
    }
    // AUTO ON. The switch opened the next wave on this read (the fold said so); a wave that is not `ready` has its own
    // entry gate in the way, and a gate that has not opened is never stepped over by a start.
    if (next.autoOpen && next.autoOpen.open !== true) {
      const why = String(next.autoOpen.why || `${there} was not opened by ${here}'s switch`);
      notes.push({ code: "next-shut", why });
      return plan({ card: cardRef, waveId, action: "refused", stamp: stamp("refused", null, why) });
    }
    if (next.state !== "ready") {
      const why = `${here} done, but ${there} reads ${next.state}: ${next.stateWhy || "no reason was given"} - nothing is started under a gate that has not opened`;
      notes.push({ code: "next-unready", why });
      return plan({ card: cardRef, waveId, action: "refused", stamp: stamp("refused", null, why) });
    }
    const member = firstQueued(next);
    if (!member) {
      const why = `${here} done and ${there} is open, but it holds no queued member to start`;
      notes.push({ code: "next-no-queued", why });
      return plan({ card: cardRef, waveId: next.id, action: "opened", stamp: stamp("opened", null, why, next.id) });
    }
    const row = rowForMember(member);
    const ok = startable(row, { liveFor });
    if (!ok.ok) {
      notes.push({ code: "start-refused", why: ok.why });
      return plan({ card: cardRef, waveId: next.id, action: "refused", stamp: stamp("refused", memberId(member), ok.why, next.id) });
    }
    const why = `${here} reads done (${baseWhy}); its auto switch is on, so ${there} opened and #${member.id} is its first queued member - started by this settle`;
    return plan({ card: cardRef, waveId: next.id, action: "opened", stamp: stamp("opened", memberId(member), why, next.id), start: { assistantId: row.assistantId, task: row.task } });
  }

  // CASE 2: the wave is open and progressing. Open means a switch opened it or some member has left `queued`; a wave
  // nobody has touched holds every card queued and waits for a person, whatever its own switch says.
  const opened = wave.autoOpen?.open === true || members.some((m) => m.state !== "queued");
  if (!opened) {
    notes.push({ code: "unopened", why: `${labelOf(wave)} reads ${wave.state} and nothing of it has been started: a person opens it` });
    return plan({ card: cardRef, waveId });
  }
  if (running.length) {
    notes.push({ code: "wave-running", why: `${labelOf(wave)} still holds ${running.map((m) => `#${m.id}`).join(", ")} running: nothing starts beside it` });
    return plan({ card: cardRef, waveId });
  }
  if (wave.state !== "ready") {
    notes.push({ code: "wave-blocked", why: `${labelOf(wave)} reads ${wave.state}: ${wave.stateWhy || "no reason was given"} - nothing starts inside it` });
    return plan({ card: cardRef, waveId });
  }
  const member = firstQueued(wave);
  if (!member) {
    notes.push({ code: "no-queued", why: `${labelOf(wave)} holds no queued member: nothing to start` });
    return plan({ card: cardRef, waveId });
  }
  const row = rowForMember(member);
  const ok = startable(row, { liveFor });
  if (!ok.ok) {
    notes.push({ code: "start-refused", why: ok.why });
    return plan({ card: cardRef, waveId, action: "refused", stamp: stamp("refused", memberId(member), ok.why) });
  }
  const why = `${labelOf(wave)} is open and #${member.id} is its next queued member, with nothing of the wave running: started by this settle, whatever the auto switch says`;
  return plan({ card: cardRef, waveId, action: "start", stamp: stamp("start", memberId(member), why), start: { assistantId: row.assistantId, task: row.task } });
}

/**
 * Decide one PERSON'S PRESS on a wave's press sentence, purely. No store, no start: a plan a caller can assert on
 * and then perform.
 *
 * THE PRESS IS THE SENTENCE THE READ OWED. It exists on a wave that reads `ready` with a predecessor already done
 * (lib/waves.js `autoSurface`), so this asks exactly that of the lane, names the first queued member, and applies the
 * same `startable` refusals the settle driver applies - with one difference the driver's own comment states: a card
 * carrying a failed attempt is a person's retry, so a person's press may start it. Nothing here opens a wave the
 * read did not offer, and nothing here starts a card the panel would refuse anywhere else.
 *
 * @param {object} args
 * @param {object} args.lane       one initiative's fold (lib/waves.js `waveLane`); only `waves` is read
 * @param {string} args.waveId     the wave the pressed sentence names
 * @param {Array}  args.rows       [{assistantId, task}] every assistant's queued cards, in queue order
 * @param {function} args.liveFor  (tree) => the live job in it, or null
 * @returns {{ok: boolean, code: string, waveId: string|null, label: string|null, why: string,
 *            start?: {assistantId: string, task: object}}}
 */
export function planWaveOpen({ lane, waveId, rows = [], liveFor = () => null } = {}) {
  const waves = Array.isArray(lane?.waves) ? lane.waves : [];
  const wanted = String(waveId || "");
  const wave = waves.find((w) => String(w.id) === wanted) || null;
  const refuse = (code, why, extra = {}) => ({ ok: false, code, waveId: wave ? String(wave.id) : null, label: wave ? labelOf(wave) : null, why, ...extra });
  if (!wave) return refuse("wave-missing", `no wave ${wanted || "(none)"} in this initiative's lane - nothing is started`);
  const label = labelOf(wave);
  // THE SENTENCE MUST BE OWED. A press on a wave whose read owes no press sentence is a stale control or a caller
  // that made a wave up: the surface is the fold's own answer and is never inferred here.
  const offered = wave.autoOpen && wave.autoOpen.surface ? String(wave.autoOpen.surface) : "";
  if (!offered) {
    return refuse("no-surface", `${label} is not owed a press sentence on this read: ${wave.autoOpen?.why || "nothing is waiting for a person to open it"} - nothing is started`);
  }
  if (wave.state === "empty") return refuse("no-members", `${label} has no members - file its tasks`);
  if (wave.state !== "ready") {
    return refuse("not-ready", `${label} reads ${wave.state}: ${wave.stateWhy || "no reason was given"} - a wave opens only when it reads ready, its entry gate met with nothing running`);
  }
  const member = firstQueued(wave);
  if (!member) return refuse("no-queued", `${label} is ready but holds no queued member to start`);
  const byKey = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.task) byKey.set(`${Number(row.task.id)}@${normTree(row.task.worktree)}`, row);
  }
  const row = byKey.get(`${Number(member.id)}@${normTree(member.worktree)}`) || null;
  if (!row) return refuse("no-row", `#${member.id} names ${member.worktree || "no tree"}, and no queue row of its owner matches it - nothing is started`, { taskId: memberId(member) });
  const ok = startable(row, { liveFor, byHand: true });
  if (!ok.ok) return refuse("start-refused", ok.why, { taskId: memberId(member) });
  const why = `${label} is ready and its press opens it: #${member.id} is its first queued member, started now`;
  return { ok: true, code: "open", waveId: String(wave.id), label, taskId: memberId(member), why, start: { assistantId: row.assistantId, task: row.task } };
}

/**
 * Decide the hand-off a READ owes: the waves a switch opened on that read, and the one card each of them starts.
 *
 * THIS IS THE SETTLE-LESS CASE (queue row 1795). The crossing in `planWaveAdvance` needs a settle of a card in the
 * closing wave, and a wave can close without one: a card whose run had already ended and whose pull request merged
 * later is closed by the panel's own eager completion, on a sweep, and no settle names it. The read then opens the
 * next wave - and before this function existed, that open started nothing while the panel said the wave had opened.
 * So the read's own answer names the card (`autoOpen.start`), and this plan turns it into the same start the press
 * and the settle make: same `startable` refusals, same `memberStartSpec`, same one-worker-per-tree check.
 *
 * A PLANNED WAVE IS THE READ'S, NOT THIS FUNCTION'S: `open === true` and `by === "auto"` come from
 * `waveAutoOpens` alone, so this cannot open a wave the lane did not. A wave whose entry gate has not opened, a wave
 * that still holds a running member, and a member carrying a decision the panel already recorded are all refused by
 * name rather than started twice.
 *
 * @returns {Array<{waveId: string, label: string, ok: boolean, code: string, why: string, taskId: number|null,
 *                  start: {assistantId: string, task: object}|null}>} one entry per opened wave
 */
export function planWaveStartOpened({ lane, rows = [], liveFor = () => null } = {}) {
  const waves = Array.isArray(lane?.waves) ? lane.waves : [];
  const byKey = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.task) byKey.set(`${Number(row.task.id)}@${normTree(row.task.worktree)}`, row);
  }
  const out = [];
  for (const wave of waves) {
    const open = wave && wave.autoOpen && typeof wave.autoOpen === "object" ? wave.autoOpen : null;
    if (!open || open.open !== true || open.by !== "auto") continue;
    const waveId = String(wave.id || "");
    const label = labelOf(wave);
    const refuse = (code, why, taskId = null) => out.push({ waveId, label, ok: false, code, why, taskId, start: null });
    if (wave.state === "empty") {
      // NAMED, NEVER SKIPPED OR INVENTED: a wave with no cards owes no start, and the sentence is the fold's own.
      refuse("no-members", `${label} has no members - file its tasks`);
      continue;
    }
    if (wave.state !== "ready") {
      refuse("not-ready", `${label} opened by ${open.from || "a switch"} but reads ${wave.state}: ${wave.stateWhy || "no reason was given"} - nothing is started under a gate that has not opened`);
      continue;
    }
    // THE CARD IS THE READ'S OWN ANSWER. `autoOpen.start` was chosen from the same member list this lane carries, so
    // this reads it rather than picking a second time; a lane with no `start` (a wave with no queued card) falls back
    // to the first queued member only when the view holds one.
    const wanted = Number(open.start && open.start.taskId) || 0;
    const members = Array.isArray(wave.members) ? wave.members : [];
    const member = wanted ? members.find((m) => Number(m?.id) === wanted) || null : firstQueued(wave);
    if (!member) {
      refuse("no-queued", `${label} opened by ${open.from || "a switch"} but holds no queued member to start`);
      continue;
    }
    const taskId = memberId(member);
    const row = byKey.get(`${Number(member.id)}@${normTree(member.worktree)}`) || null;
    const prior = waveAdvanceOf(row?.task);
    if (prior && prior.action === "opened" && String(prior.wave || "") === waveId && Number(prior.task) === Number(taskId)) {
      refuse("already-started", `#${taskId} was already started by ${label}'s open (${prior.at}) - nothing is started twice`, taskId);
      continue;
    }
    if (prior && prior.action === "refused" && String(prior.wave || "") === waveId) {
      refuse("refused-before", `#${taskId} was already refused for ${label}: ${prior.why || "no reason was recorded"} - a person retries it`, taskId);
      continue;
    }
    const ok = startable(row, { liveFor });
    if (!ok.ok) {
      refuse(ok.code, ok.why, taskId);
      continue;
    }
    out.push({
      waveId,
      label,
      ok: true,
      code: "start",
      taskId,
      why: `${label} was opened by ${open.from || "a switch"} on this read, and #${taskId} is its first queued card - started now, through the same door a press uses`,
      start: { assistantId: row.assistantId, task: row.task },
    });
  }
  return out;
}

/**
 * The spawn spec a wave member is started with, built once so the settle driver and the person's press cannot brief
 * the same card two ways: the member's own tree, its project, its row id, the assistant that owns the queue, and the
 * prompt `memberPrompt` writes.
 */
export function memberStartSpec({ task = null, wave = null, initiativeId = "", assistantId = null, branch = null } = {}) {
  const spec = {
    target: String(task?.worktree || ""),
    existing: true,
    project: task?.project || null,
    taskId: Number(task?.id),
    assistantId: String(assistantId || ""),
    prompt: memberPrompt({ wave, initiativeId, task }),
  };
  if (branch) spec.branch = String(branch);
  return spec;
}

/**
 * The prompt a wave member is started with. The card is the brief (its detail is the worker's own words), and this
 * adds only what the driver knows: which wave it is in, that the panel closes the member on its pull request, and
 * that a failed attempt is not retried by the panel.
 */
export function memberPrompt({ wave = null, initiativeId = "", position = null, count = null, task = null } = {}) {
  const title = String(task?.title || "").trim() || "(no title)";
  const waveTitle = String(wave?.title || "").trim();
  const where = wave
    ? `Wave ${Number(wave.position) || position || "?"}${count ? ` of ${count}` : ""}${waveTitle ? `: "${waveTitle}"` : ""} (${wave.id}) in initiative ${initiativeId || wave.initiativeId || "(no initiative id)"}.`
    : `Initiative ${initiativeId || "(no initiative id)"}.`;
  const lines = [
    `Queue task #${task?.id}: ${title}`,
    "",
    where,
    "This card is part of a wave: the card before it settled, so the panel started this one. Do the card, and only the card.",
    "The panel closes this member when its pull request reads MERGED; do not close the queue row yourself. If the card cannot be done, say so plainly in your final message, because a failed run returns the card to the queue and nothing is retried automatically.",
    "",
    String(task?.detail || "").trim() || "The card carries no detail; the title is the brief.",
  ];
  const files = Array.isArray(task?.files) ? task.files.filter(Boolean) : [];
  if (files.length) lines.push("", `Files this card claims: ${files.join(", ")}`);
  const tree = String(task?.worktree || "").trim();
  if (tree) lines.push("", `Work in ${tree}${task?.project ? ` (project ${task.project})` : ""}. Report the pull request URL and the branch you landed on.`);
  return lines.join("\n");
}

/**
 * The composer: the settle door the job store calls, the store reads, the one write, and the start.
 *
 * Everything heavy is a dependency of the composition root (server.js), never a module-level singleton, so a test can
 * build one of these over a temp state dir and a stub spawner and prove the same decisions.
 */
export function createWaveDriver({
  waves = null,
  assistant = null,
  jobs = null,
  rowFor = () => null,
  templateExists = null,
  waveEvidence = null,
  log = () => {},
  now = () => Date.now(),
  liveInTree = null,
} = {}) {
  if (!waves || typeof waves.waveById !== "function") throw new Error("createWaveDriver needs the Waves store");
  if (!assistant) throw new Error("createWaveDriver needs the Assistant (its queues and its one start path)");
  let chain = Promise.resolve();

  const queueRows = () => {
    const rows = [];
    for (const rec of Array.isArray(assistant.assistants) ? assistant.assistants : []) {
      let view = null;
      try {
        view = assistant.queueView(rec.id);
      } catch {
        continue; // its own pane reports the error; a wave advance must not fail because one queue cannot be read
      }
      for (const task of Array.isArray(view?.tasks) ? view.tasks : []) rows.push({ assistantId: String(rec.id), task });
    }
    return rows;
  };

  const liveFor = (tree) => {
    if (typeof liveInTree === "function") return liveInTree(tree) || null;
    const list = typeof jobs?.list === "function" ? jobs.list() : typeof assistant.jobs?.list === "function" ? assistant.jobs.list() : [];
    // THE PANEL'S OWN REFUSAL, not a copy of it: `liveJobsInTree` is the lookup `jobs.create` refuses the second cut
    // on, so "a live agent stands in that tree" has one meaning in one place.
    return liveJobsInTree(list, tree)[0] || null;
  };

  const writeStamp = (card, stamp) => {
    const rec = assistant.assistantRecord(card.assistantId);
    if (!rec) return false;
    const file = assistant.queuePathOf(rec);
    const out = readQueueFile(file);
    const at = out.tasks.findIndex((t) => Number(t.id) === Number(card.task.id));
    if (at < 0) return false;
    out.tasks[at] = { ...out.tasks[at], waveAdvance: stamp };
    assistant.writeQueue(file, out.tasks, out.nextId);
    return true;
  };

  const advance = async (settle) => {
    if (!settle || typeof settle !== "object") return null;
    const key = settleKey(settle);
    if (!key) return null;
    // THE CHEAP GATE: read the queues first, and leave without a sweep when the settle names no card in a wave. Most
    // settles are not wave members, and a sweep per settle would make this driver the busiest thing on the box.
    let rows = queueRows();
    const first = settleCard(rows, settle);
    if (!first) return null;
    if (!String(first.task.waveId || "").trim()) {
      // THE SETTLE NOTE (Phase 0, R6 of the initiative drive): a card that names no wave and sits in a tree an
      // initiative holds writes one reminder on that initiative, once an hour. It is not a wave decision - nothing is
      // driven and no stamp is written - so this branch returns before the sweep. A panel with no initiative store, a
      // card with no tree or an unfiled tree writes nothing: `planSettleNote` answers null for all three.
      const note = planSettleNote({ initiatives: assistant.initiatives || null, task: first.task, now: now() });
      if (note) {
        if (!note.due) {
          log(`waves: #${first.task.id} no-wave-note: ${note.why}`);
        } else if (typeof assistant.initiatives?.addNote !== "function") {
          log(`waves: #${first.task.id} no-wave-note: this panel's initiative store cannot log a note`);
        } else {
          let out = null;
          try {
            out = assistant.initiatives.addNote({ initiative: note.initiative, text: note.text, by: "panel" });
          } catch (err) {
            out = { ok: false, error: String((err && err.message) || err) };
          }
          // A refused note (the log at its 200-entry cap, an unreadable store) is a log line, never a failed settle:
          // the card has already settled and the note is a reminder, not the work.
          if (out?.ok && out.changed !== false) log(`waves: #${first.task.id} no-wave-note: "${note.text}" on ${note.initiative}`);
          else log(`waves: #${first.task.id} no-wave-note: ${out?.error || "the note was not written"}`);
        }
      }
      return null;
    }
    const wave = waves.waveById(String(first.task.waveId));
    if (!wave) return null;
    // The row still reads `running` until the queue sweep folds the settled run into it (lib/assistant/queue.js
    // `settleTasks`), so the sweep runs before the decision - the same order `advancePipelineTree` uses.
    try {
      await assistant.sweepQueues();
    } catch (err) {
      log(`waves: the queue sweep before a wave advance failed: ${String((err && err.message) || err)}`);
    }
    rows = queueRows();
    let evidence = null;
    if (typeof waveEvidence === "function") {
      try {
        // A settle is the read that must see the merge that just happened. It does: a landing answer is keyed on the
        // ref's tip, so a main that moved is re-read rather than served from a memo. The artefact paths are the ones
        // the lane it is about to fold names, or a file-exists gate would answer cannot tell here and hold a wave the
        // panel itself is deciding to advance.
        const map = await waveEvidence({
          tasks: rows.map((r) => r.task),
          rowFor,
          paths: typeof waves.wavesFor === "function" ? waveFileExistsPaths(waves.wavesFor(wave.initiativeId)) : [],
        });
        evidence = map instanceof Map ? map : null;
      } catch (err) {
        log(`waves: the evidence read before a wave advance failed: ${String((err && err.message) || err)}`);
      }
    }
    const tasks = rows.map((r) => r.task);
    const lane = waveLane({ waves, initiativeId: wave.initiativeId, tasks, rowFor, templateExists, evidenceFor: (m) => (evidence ? evidence.get(m.key) || null : null) });
    const plan = planWaveAdvance({ lane, rows, settle, now: now(), liveFor, by: "panel" });
    const card = settleCard(rows, settle);
    if (!card) return plan;
    for (const note of plan.notes) log(`waves: #${card.task.id} ${note.code}: ${note.why}`);
    let stamp = plan.stamp;
    if (plan.start) {
      // THE PROMPT NAMES THE WAVE THE STARTED CARD IS IN, not the wave whose settle made the decision: an auto open
      // starts a card in the NEXT wave, and a card told it is in wave 1 would be briefed wrong.
      const startWave = waves.waveById(String(plan.start.task.waveId || "")) || wave;
      const spec = memberStartSpec({
        task: plan.start.task,
        wave: startWave,
        initiativeId: startWave.initiativeId || wave.initiativeId,
        assistantId: plan.start.assistantId,
      });
      const boardRow = rowFor(String(spec.project || ""), spec.target);
      if (boardRow && boardRow.branch) spec.branch = String(boardRow.branch);
      try {
        const job = await assistant.startSpawn(spec, { source: "wave", assistantId: plan.start.assistantId });
        // THE CUT ASKED: the member's row is PARKED on the permission card, and the answer resumes it (lib/turnover-ask.js).
        // That is not a refusal and nothing is stamped - a replay would only ask the same question a second time.
        if (job?.asked) log(`waves: #${plan.start.task.id} is parked on permission ${job.turnover?.requestId || "(no record)"} - the answer cuts the feature's container and starts it`);
        else {
          if (!job || !job.id) throw new Error("the spawner started nothing");
          log(`waves: #${card.task.id} started #${plan.start.task.id} (${job.thread || job.id}) after its settle`);
        }
      } catch (err) {
        // A start that cannot be made is a decision, not a retry: the refusal is written on the card, so a replay of
        // this settle does not try again and a person reads what happened.
        const why = `#${plan.start.task.id} could not be started: ${String((err && err.message) || err)}`;
        log(`waves: ${why}`);
        stamp = { ...plan.stamp, action: "refused", task: plan.start.task.id, why };
      }
    }
    if (stamp) {
      const written = writeStamp(card, stamp);
      if (written) assistant.journalAdd("wave", currentThread(card.task), `#${card.task.id} ${stamp.wave || wave.id}: ${stamp.action}${stamp.task ? ` #${stamp.task}` : ""} - ${stamp.why}`);
    }
    return { ...plan, stamp };
  };

  /**
   * THE SETTLE-LESS HAND-OFF (queue row 1795), on the panel's own tick.
   *
   * `advance` above needs a settle that names a card of the closing wave, and a wave can close with no settle at all:
   * a card whose run had already ended and whose pull request merged afterwards is closed by the panel's eager
   * completion during a queue sweep. Nothing then crosses into the next wave, the next read opens it, and (before
   * this pass) its first card sat queued while the panel said the wave had opened.
   *
   * So this walks the initiatives that hold a switch (`auto === true`), folds the lane, and performs what the READ
   * already decided: `planWaveStartOpened` names the one card each opened wave owes, and it is started through the
   * same `memberStartSpec` + `assistant.startSpawn` the press uses, with the same refusals. A refusal is a sentence
   * on the card (a `refused` stamp), never a silent nothing and never a retry of a decision a person owns.
   *
   * NO EVIDENCE READ HERE, ON PURPOSE. A wave that closes on its membership needs none, which is the reported case;
   * a wave whose exit gate has to be read on the host is the settle path's case, which reads the evidence before it
   * decides. A gate this pass cannot read answers cannot tell, and a cannot-tell gate blocks - the safety direction.
   */
  const advanceOpenedPass = async () => {
    const out = [];
    if (typeof waves.initiativeIds !== "function") return out;
    // STAGE ONE IS CHEAP AND READS THE QUEUE FILES ONLY, the way the initiatives read's own memo key does: the rows
    // are the queue's own fields, and this runs on every tick. A wave can owe a start only when it is CLOSED and the
    // wave after it holds a queued card - a fact about the rows, with no fold, no evidence read and no host call. A
    // board whose switches never fired never gets past this loop.
    const byWave = new Map();
    for (const rec of Array.isArray(assistant.assistants) ? assistant.assistants : []) {
      let queue = null;
      try {
        const file = typeof assistant.queuePathOf === "function" ? assistant.queuePathOf(rec) : null;
        queue = file ? readQueueFile(file) : null;
      } catch {
        queue = null; // its own pane reports the error; a wave pass must not fail because one queue cannot be read
      }
      for (const task of Array.isArray(queue?.tasks) ? queue.tasks : []) {
        const waveId = String(task?.waveId ?? "").trim();
        if (!waveId) continue;
        const bucket = byWave.get(waveId) || [];
        bucket.push(task);
        byWave.set(waveId, bucket);
      }
    }
    if (!byWave.size) return out;
    const owed = new Set();
    for (const initiativeId of waves.initiativeIds()) {
      const records = waves.wavesFor(initiativeId) || [];
      for (let at = 0; at < records.length - 1; at += 1) {
        const rec = records[at];
        if (rec.auto !== true) continue;
        const next = records[at + 1];
        const members = byWave.get(String(rec.id)) || [];
        if (!members.length) continue;
        // A WAVE THAT HAS NOT CLOSED OWES NOTHING: every member closed is the membership close (a gate this pass
        // cannot read blocks, which is what holds a gated wave back until the settle path reads its evidence).
        if (!members.every((task) => task.state === "done" || normAbandoned(task.abandoned))) continue;
        const owedCards = byWave.get(String(next.id)) || [];
        if (!owedCards.some((task) => task.state === "queued")) continue;
        owed.add(initiativeId);
        break;
      }
    }
    if (!owed.size) return out;
    // STAGE TWO PAYS FOR THE FOLD, and only for an initiative that owes a start on this tick.
    const rows = queueRows();
    if (!rows.length) return out;
    const tasks = rows.map((row) => row.task);
    for (const initiativeId of owed) {
      const lane = waveLane({ waves, initiativeId, tasks, rowFor, templateExists, evidenceFor: () => null });
      for (const plan of planWaveStartOpened({ lane, rows, liveFor })) {
        if (!plan.ok) {
          // The two "already answered" codes are the ordinary second pass, not news for the log.
          if (plan.code !== "already-started" && plan.code !== "refused-before") log(`waves: ${plan.waveId} open hand-off refused (${plan.code}): ${plan.why}`);
          out.push(plan);
          continue;
        }
        const startWave = waves.waveById(plan.waveId) || null;
        const spec = memberStartSpec({
          task: plan.start.task,
          wave: startWave,
          initiativeId: startWave?.initiativeId || initiativeId,
          assistantId: plan.start.assistantId,
        });
        const boardRow = rowFor(String(spec.project || ""), spec.target);
        if (boardRow && boardRow.branch) spec.branch = String(boardRow.branch);
        const at = new Date(now()).toISOString();
        const card = { assistantId: plan.start.assistantId, task: plan.start.task };
        let job = null;
        try {
          job = await assistant.startSpawn(spec, { source: "wave", assistantId: plan.start.assistantId });
        } catch (err) {
          const why = `#${plan.taskId} could not be started by ${plan.label}'s open: ${String((err && err.message) || err)}`;
          log(`waves: ${why}`);
          writeStamp(card, { at, by: "panel", wave: plan.waveId, job: null, action: "refused", task: plan.taskId, why });
          out.push({ ...plan, ok: false, code: "start-failed", why });
          continue;
        }
        if (job?.asked) {
          // THE CUT ASKED: the row is parked on the permission card and no decision is written - the answer starts it.
          log(`waves: ${plan.waveId} open hand-off parked on permission ${job.turnover?.requestId || "(no record)"} - the answer starts #${plan.taskId}`);
          out.push({ ...plan, ok: false, code: "asked", why: "parked on a permission card" });
          continue;
        }
        if (!job || !job.id) {
          const why = `#${plan.taskId} was not started by ${plan.label}'s open: the spawner started nothing`;
          log(`waves: ${why}`);
          writeStamp(card, { at, by: "panel", wave: plan.waveId, job: null, action: "refused", task: plan.taskId, why });
          out.push({ ...plan, ok: false, code: "start-failed", why });
          continue;
        }
        // THE STAMP IS ON THE CARD THAT STARTED, and it is what makes a second pass (or a restart) start nothing
        // twice: the member is no longer `queued`, and its stamp names the wave whose open started it.
        writeStamp(card, { at, by: "panel", wave: plan.waveId, job: String(job.id), action: "opened", task: plan.taskId, why: plan.why });
        try {
          assistant.journalAdd("wave", job.thread || currentThread(plan.start.task), `${plan.label} ${plan.waveId} opened by its predecessor's switch: started #${plan.taskId} (${job.thread || job.id})`);
        } catch {
          /* a journal that cannot be written is not a failed start: the run exists and the lane says so */
        }
        log(`waves: ${plan.waveId} opened by its switch - started #${plan.taskId} (${job.thread || job.id})`);
        out.push({ ...plan, job: { id: job.id, thread: job.thread || null } });
      }
    }
    return out;
  };

  const api = {
    /** One settle in, one advance out. Serialised: two settles in the same tick read each other's writes. */
    advanceSettle(settle = {}) {
      const next = chain.then(
        () => advance(settle).catch((err) => log(`waves: the advance for a settle failed: ${String((err && err.message) || err)}`)),
        () => advance(settle).catch((err) => log(`waves: the advance for a settle failed: ${String((err && err.message) || err)}`)),
      );
      chain = next;
      return next;
    },
    /**
     * One pass over the waves a READ opened, on the same chain as the settles: the two cannot interleave, so the card
     * a settle starts and the card an open starts are never the same cut made twice.
     */
    advanceOpened() {
      const run = () =>
        advanceOpenedPass().catch((err) => {
          log(`waves: the advance for an opened wave failed: ${String((err && err.message) || err)}`);
          return [];
        });
      const next = chain.then(run, run);
      chain = next;
      return next;
    },
  };
  // THE PANEL'S OWN CLOCK, AND THE ONLY HANDLE THE TICK NEEDS. server.js builds this driver after the Assistant, so
  // the pass is published on the Assistant it was handed rather than threaded back through the composition root: the
  // tick calls it when its queue sweep wrote, which is exactly when a card closed without a settle.
  if (assistant && (typeof assistant === "object" || typeof assistant === "function")) {
    assistant.waveOpenedTick = () => {
      void api.advanceOpened();
    };
  }
  return api;
}
