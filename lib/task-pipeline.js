// What a task is doing, pipeline-wise: nothing yet (the assistant decides), or a named pipeline from an imported
// bundle at a named stage, since a moment the record stored.
//
// This is the read side of a task record. The panel's job record already carries a `pipeline` key, and it means
// something else: the TREE's rung on the local → investigation → turnover ladder, `{id, stage, since, history[]}`
// (lib/pipelines.js §3). A bundle pipeline is a different object — a studio-authored sequence of stages with artifacts
// and gates — so its assignment is a different field. Two meanings on one key is how a card says "turnover" and a
// chip says "stage 4 of 13" about the same record, so this module fixes the new field as `pipelineRun`:
//
//   { pipelineRun: null }                                                            → the assistant decides
//   { pipelineRun: { pipeline: "poc-to-uat", stage: "S3", enteredAt: "2026-…Z" } }    → where it is, and since when
//
// Four rules decide the shape:
//
//   1. Absence and breakage are different answers. No record at all is `assistant-decides`; a record that names a
//      pipeline the bundle does not hold, or a stage the pipeline does not hold, is `unresolved` and says why. Falling
//      back to "the assistant decides" on a broken assignment would silently drop the pipeline a reader chose, and the
//      card would look normal while the work was not on the pipeline at all.
//   2. Time is STORED, never timed. `enteredAt` is the only clock and `now` is an argument, so the elapsed time is a
//      function of two timestamps and a test can fix one of them. A running timer in a page is a display of this
//      number; it is never the number.
//   3. A stamp is a UTC instant (`Date#toISOString()`, e.g. `2026-11-03T14:05:09.123Z`). A local-time string has no
//      zone, and subtracting one from a clock is a guess that is wrong twice a year — so it is refused, not guessed.
//   4. Nothing here writes lib/jobs.js. The record's read and the two transitions that maintain `enteredAt` live
//      here, so the store's write (a later task) and the window's display (#55) are built against one definition
//      instead of two that disagree about the field's name.
import { pipelineById, stageById } from "./pipeline-bundle.js";

// The field on a task/job record. Not `pipeline`: see the header.
export const TASK_PIPELINE_FIELD = "pipelineRun";

// The mode a task with no assignment reports. A string, not a boolean, because the card says it in words.
export const ASSISTANT_DECIDES = "assistant-decides";

// The panel's own stamps are `Date#toISOString()`: UTC, seconds, an optional fraction, `Z`. See rule 3. The
// fraction's LENGTH is not the panel's to bound: a hand-off written by another tool can carry microseconds
// (`2026-11-06T19:28:20.426123Z`), and a stamp that is a real UTC instant must not be refused because its fraction
// has more than three digits. The pattern accepts any run of digits; the parser is what reads them.
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
// The seconds before the fraction, so a refusal can tell "no zone at all" from "a zone, and a fraction that does not
// parse". A stamp wearing a `Z` has its zone; what it may have got wrong is the fraction.
const SECONDS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A `now` may arrive from a route (a number), from a test (a Date) or from a record (a string). One reader, so every
// caller's clock is interpreted the same way.
function clockMs(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "number") return now;
  const ms = Date.parse(String(now ?? ""));
  return Number.isFinite(ms) ? ms : NaN;
}

// How long a task has been in the stage it entered at `enteredAt`. `ms` is null when the record cannot answer, never
// NaN and never a guess. A stamp later than the clock is clamped to zero and flagged: a board that shows "-4s in
// stage" for a clock skew of a few seconds is worse than one that shows 0 and can say the stamp is ahead.
export function elapsedInStage(enteredAt, { now = Date.now() } = {}) {
  return elapsedFrom(enteredAt, { now, field: "enteredAt", what: "the time in this stage" });
}

// How long a ROW has existed, from its OWN `createdAt`.
//
// Not `startedAt`. That stamp belongs to the current run, and a pipeline row clears it at every stage move
// (`setTaskState("queued")` sets `startedAt: null`), so a 38-minute loop reads 5 minutes of "started" and the row's
// real age disappears: round 7's row was created at 23:18:31, its last stage started at 00:32:43, and it finished at
// 00:38:15 — 1 h 19 m 44 s of wall time reported as 5 m 32 s of "time in stage". `createdAt` is written once, when the
// row is filed, and nothing moves it.
export function elapsedSince(createdAt, { now = Date.now() } = {}) {
  return elapsedFrom(createdAt, { now, field: "createdAt", what: "the age of this row" });
}

// One reader for both stamps: the rule (UTC, `Date#toISOString()`, clamped at zero) is the same, and only the field a
// refusal names and the sentence it says differ.
function elapsedFrom(raw, { now = Date.now(), field = "enteredAt", what = "the elapsed time" } = {}) {
  const stamp = text(raw);
  if (!stamp) return { ok: false, ms: null, future: false, reason: `the record carries no ${field}, so ${what} is not computable` };
  if (!STAMP_RE.test(stamp)) {
    // Two different faults, two different sentences. A stamp with no `Z` has no zone the panel can subtract from;
    // a stamp that carries its `Z` and still does not match has its zone and a fraction the guard cannot read.
    // One sentence for both sends the reader to repair a zone that is already right.
    const zoned = /Z$/.test(stamp) && SECONDS_RE.test(stamp);
    return {
      ok: false,
      ms: null,
      future: false,
      reason: zoned
        ? `${field} ${JSON.stringify(stamp)} carries its UTC zone, but the fraction after the seconds cannot be read - the panel stores Date#toISOString(), and a fraction is digits only`
        : `${field} ${JSON.stringify(stamp)} is not a UTC instant — the panel stores Date#toISOString(), and a local-time stamp has no zone to subtract from`,
    };
  }
  const entered = Date.parse(stamp);
  const clock = clockMs(now);
  if (!Number.isFinite(entered)) return { ok: false, ms: null, future: false, reason: `${field} ${JSON.stringify(stamp)} is not a real instant` };
  if (!Number.isFinite(clock)) return { ok: false, ms: null, future: false, reason: "the clock this was asked against is not a real instant" };
  const delta = clock - entered;
  return { ok: true, ms: Math.max(0, Math.round(delta)), future: delta < 0, reason: null };
}

function assistantDecides() {
  return {
    mode: ASSISTANT_DECIDES,
    ok: true,
    pipeline: null,
    title: null,
    stage: null,
    stageTitle: null,
    position: null,
    count: null,
    enteredAt: null,
    elapsed: null,
    reason: "no pipeline is assigned — the assistant decides what this task does",
  };
}

function unresolved({ pipeline = null, stage = null, enteredAt = null, reason }) {
  return {
    mode: "unresolved",
    ok: false,
    pipeline: text(pipeline) || null,
    title: null,
    stage: text(stage) || null,
    stageTitle: null,
    position: null,
    count: null,
    enteredAt: text(enteredAt) || null,
    elapsed: null,
    reason,
  };
}

// What a card reads: which pipeline, which stage, where that stage sits in the sequence, and how long the task has
// been there. `bundle` is the loaded object from lib/pipeline-bundle.js (a refusal is never passed here: a caller with
// a refused bundle has nothing to resolve against and should say so itself).
export function resolveTaskPipeline(task, { bundle = null, now = Date.now() } = {}) {
  const run = isObject(task) ? task[TASK_PIPELINE_FIELD] : null;
  // The ROW's own age, from `createdAt`, computed for every mode. It is not the stage clock and it is not `startedAt`
  // (which a pipeline row rewrites at every stage move): it answers "how long has this row existed", which is the one
  // number a reader can compare a 38-minute loop against.
  const sinceCreated = { ...elapsedSince(isObject(task) ? task.createdAt : null, { now }), at: isObject(task) && text(task.createdAt) ? text(task.createdAt) : null };
  const fail = (args) => ({ ...unresolved(args), sinceCreated });
  if (run == null) return { ...assistantDecides(), sinceCreated };
  if (!isObject(run)) {
    return fail({ reason: `pipelineRun is ${JSON.stringify(run)}, not a pipeline assignment — a written record that is not an assignment cannot be read as one` });
  }

  const pipelineId = text(run.pipeline);
  if (!pipelineId) {
    return fail({
      stage: run.stage,
      enteredAt: run.enteredAt,
      reason: "pipelineRun names no pipeline — leave it null to mean the assistant decides, because an empty record is not that",
    });
  }
  if (!bundle) {
    return fail({ pipeline: pipelineId, stage: run.stage, enteredAt: run.enteredAt, reason: `the task names pipeline "${pipelineId}", and no bundle is loaded to read it from` });
  }

  const pipeline = pipelineById(bundle, pipelineId);
  if (!pipeline) {
    const held = (bundle.pipelines || []).map((p) => p.id);
    return fail({
      pipeline: pipelineId,
      stage: run.stage,
      enteredAt: run.enteredAt,
      reason: `the task names pipeline "${pipelineId}", which the bundle does not hold (it holds ${held.length ? held.join(", ") : "none"})`,
    });
  }

  const stageId = text(run.stage);
  if (!stageId) {
    return fail({ pipeline: pipelineId, enteredAt: run.enteredAt, reason: `pipeline "${pipelineId}" is assigned, but the record names no stage — a position in the sequence cannot be read from a record without one` });
  }
  const stage = stageById(pipeline, stageId);
  if (!stage) {
    return fail({
      pipeline: pipelineId,
      stage: stageId,
      enteredAt: run.enteredAt,
      reason: `pipeline "${pipelineId}" holds no stage "${stageId}" (it holds ${pipeline.order.join(", ")})`,
    });
  }

  const enteredAt = text(run.enteredAt);
  const elapsed = elapsedInStage(enteredAt, { now });
  if (!elapsed.ok) {
    return fail({ pipeline: pipelineId, stage: stageId, enteredAt, reason: elapsed.reason });
  }

  const visit = visitOf(run, stage.id);
  const entry = stageRunFor(run, { stage: stage.id, visit });
  return {
    mode: "pipeline",
    ok: true,
    pipeline: pipeline.id,
    title: pipeline.title,
    stage: stage.id,
    stageTitle: stage.title,
    position: stage.position,
    count: pipeline.stages.length,
    enteredAt,
    elapsed,
    // The stage run this row is in, and the ledger behind it. Both are READS of the record: a record written before
    // the ledger existed answers one visit of the stage it is in, and an empty list (lib/task-pipeline.js §2.4). The
    // id names the attempt the row is IN - the newest entry for the visit - so a retried visit does not answer with
    // the id of the attempt that already settled.
    visit,
    stageRunId: (entry && text(entry.id)) || stageRunId(pipeline.id, stage.id, visit),
    stageRuns: stageRunsOf(run),
    decision: (entry || {}).decision || null,
    // The row's clock, beside the stage's: `elapsed` is how long it has stood in this stage, and this is how long the
    // row has existed. Stored stamps against the caller's clock, exactly as `elapsed` is.
    sinceCreated,
    reason: null,
  };
}

// ---- the stage run: identity and the ledger -------------------------------------------------------------------
// One entry into one stage, by one agent. The id is a string - `<pipeline>/<stage>#<visit>` for the first attempt of a
// visit and `<pipeline>/<stage>#<visit>.<attempt>` for a later one - so a journal line, a park's reason, a test's
// assertion and a person's question name the same thing, and a bundle re-export that inserts a stage in the middle
// does not renumber anything. An INDEX would: it is a position in a list that the bundle owns.
//
// The attempt suffix exists because ONE VISIT CAN BE STARTED MORE THAN ONCE: a spawn that failed before the link, a
// retry after a start that had already linked a thread. Two entries sharing a `#<visit>` id let a later settle stamp
// whichever entry the stage/visit match reached (round 4: the critic's thread and job on the drafter's entry). The
// first attempt keeps the old id, so every stored record and every journal line naming `p/s1#1` still names one run.
export const STAGE_RUNS_MAX = 30;
export const STAGE_RUNS_DROPPED = "runsDropped";

export function stageRunId(pipeline, stage, visit, attempt = 1) {
  const pipelineId = text(pipeline);
  const stageId = text(stage);
  if (!pipelineId || !stageId) return null;
  const n = Number(visit);
  const v = Number.isInteger(n) && n > 0 ? n : 1;
  const a = Number(attempt);
  // The first attempt has no suffix: `stageRunId("p", "s1", 1)` is still "p/s1#1", which is the id every record
  // written before attempts existed carries.
  return `${pipelineId}/${stageId}#${v}${Number.isInteger(a) && a > 1 ? `.${a}` : ""}`;
}

// The attempt an entry IS, read out of its own id. The suffix is the ledger's only durable ordinal: the cap
// (`STAGE_RUNS_MAX`) drops the oldest entries, so counting what is left would re-mint an id the ledger already used.
function attemptOf(entry) {
  const hit = /#\d+\.(\d+)$/.exec(text(entry && entry.id));
  return hit ? Math.max(1, Number(hit[1])) : 1;
}

function nextAttemptOf(list, stageId, visit) {
  let max = 0;
  for (const entry of list) {
    if (text(entry.stage) !== stageId || Number(entry.visit) !== visit) continue;
    max = Math.max(max, attemptOf(entry));
  }
  return max + 1;
}

// How many times this record has entered each stage. A record written before this counter existed has no `visits`:
// it is read as ONE visit of the stage it is in, and nothing is written back on a read (§2.4). That answer is why the
// counter can be added to a live queue file at all — every existing row already is where it says it is.
export function visitsOf(run) {
  const out = {};
  const stored = isObject(run) && isObject(run.visits) ? run.visits : null;
  if (stored) {
    for (const [stage, value] of Object.entries(stored)) {
      const n = Number(value);
      if (text(stage) && Number.isInteger(n) && n > 0) out[text(stage)] = n;
    }
  }
  if (!Object.keys(out).length && isObject(run) && text(run.stage)) out[text(run.stage)] = 1;
  return out;
}

export function visitOf(run, stage) {
  const id = text(stage);
  const visits = visitsOf(run);
  return Number.isInteger(visits[id]) && visits[id] > 0 ? visits[id] : 1;
}

// The ledger of stage runs, newest last. Absent on a record from before the ledger, which reads as an EMPTY list —
// "nothing was recorded", never "nothing ran" (the drawing keeps its index fallback for those rows).
export function stageRunsOf(run) {
  const list = isObject(run) && Array.isArray(run.stageRuns) ? run.stageRuns : [];
  return list.filter((entry) => isObject(entry) && text(entry.stage)).map((entry) => ({ ...entry }));
}

// The ledger's cap, applied by the WRITER and nowhere else: `pickTask` carries `pipelineRun` verbatim (§7.8), so a
// trim in the queue's schema would never run. The one number the cap must not lose is `runsDropped`.
function withTrimmedRuns(run, runs) {
  const list = Array.isArray(runs) ? runs.slice() : [];
  const dropped = Math.max(0, Number(run && run[STAGE_RUNS_DROPPED]) || 0);
  if (list.length <= STAGE_RUNS_MAX) return { runs: list, dropped };
  return { runs: list.slice(list.length - STAGE_RUNS_MAX), dropped: dropped + (list.length - STAGE_RUNS_MAX) };
}

function putRuns(run, runs) {
  const { runs: kept, dropped } = withTrimmedRuns(run, runs);
  const next = { ...run, stageRuns: kept };
  if (dropped > 0) next[STAGE_RUNS_DROPPED] = dropped;
  return next;
}

// The newest entry for one stage and visit. `visit` defaults to the one the record is IN, which is what every caller
// that is acting on "the current stage run" wants.
export function stageRunFor(run, { stage = null, visit = null } = {}) {
  const stageId = text(stage) || text(run && run.stage);
  if (!stageId) return null;
  const wantVisit = Number.isInteger(Number(visit)) && Number(visit) > 0 ? Number(visit) : visitOf(run, stageId);
  const list = stageRunsOf(run);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const entry = list[i];
    if (text(entry.stage) === stageId && Number(entry.visit) === wantVisit) return entry;
  }
  return null;
}

// A stage run's TREE, as a path: a caller may hand the ledger the path or the tree record the settle stores, and the
// two have to compare equal - a stage re-cut into another tree is another run, not the first one renamed.
function treePathOf(tree) {
  if (!tree) return null;
  if (typeof tree === "string") return text(tree);
  return text(tree.path);
}

// An entry is created when the START IS ASKED FOR, not when it settles: a stage that never started still has to name
// the attempt, and a start that was refused has to leave the refusal somewhere that survives a restart (§2.2).
//
// A retry reuses the entry ONLY when it is the same attempt: the same thread, or a start that names no thread onto an
// entry that names none either. A start whose thread is already on an open entry (the link ran, the spawn came back)
// is a SECOND attempt of the visit and gets its own id; two entries sharing one id is what let a later settle stamp
// the wrong thread.
//
// The TREE is part of that identity. A stage re-cut into a second tree - the first tree was in use, the row was moved,
// the round re-cut it - names no thread yet either, so a start that only matched on stage and visit reused the first
// tree's entry, the second settle overwrote its facts, and two runs of one stage answered one id (row 79).
export function beginStageRun(task, { stage = null, at = new Date().toISOString(), thread = null, job = null, tree = null } = {}) {
  const run = isObject(task) ? task[TASK_PIPELINE_FIELD] : null;
  if (!isObject(run)) throw new TypeError("beginStageRun needs a task that is already on a pipeline");
  const stageId = text(stage) || text(run.stage);
  if (!stageId) throw new TypeError("beginStageRun needs a stage id");
  const visit = visitOf(run, stageId);
  const threadId = text(thread) || null;
  const jobId = text(job) || null;
  const treePath = treePathOf(tree);
  const list = stageRunsOf(run);
  const open = list.findIndex(
    (entry) =>
      text(entry.stage) === stageId &&
      Number(entry.visit) === visit &&
      !text(entry.status) &&
      (threadId ? text(entry.thread) === threadId : !text(entry.thread)) &&
      (!jobId || !text(entry.job) || text(entry.job) === jobId) &&
      (!treePath || !treePathOf(entry.tree) || treePathOf(entry.tree) === treePath),
  );
  const entry = {
    id: open >= 0 ? text(list[open].id) : stageRunId(run.pipeline, stageId, visit, nextAttemptOf(list, stageId, visit)),
    stage: stageId,
    visit,
    at,
    thread: threadId,
    job: jobId,
    status: null,
    decision: null,
  };
  if (open >= 0) {
    const kept = { ...list[open], ...entry, thread: list[open].thread || entry.thread, job: list[open].job || entry.job };
    if (!kept.tree && treePath) kept.tree = { path: treePath };
    list[open] = kept;
  } else {
    if (treePath) entry.tree = { path: treePath };
    list.push(entry);
  }
  return { ...task, [TASK_PIPELINE_FIELD]: putRuns(run, list) };
}

// Fill in what the panel only learns later: the thread at the link, the run's status at settle, the artifact it
// settled with, the tree facts at the moment it ran, and the decision the driver made about it.
//
// `commit` is the tree's commit AT SETTLE, full-length: the handoff this stage produces is pinned to it, and a later
// stage resolves its input there instead of at a branch name that moves. A record from before the pin has none, and
// reads as a record that could not have carried the fact rather than as a stage that settled at nothing.
export function settleStageRun(task, { stage = null, visit = null, thread = null, job = null, status = null, at = null, startedAt = null, artifact = undefined, selfCheck = undefined, tree = undefined, decision = undefined, inputs = undefined, commit = undefined, merge = undefined } = {}) {
  const run = isObject(task) ? task[TASK_PIPELINE_FIELD] : null;
  if (!isObject(run)) return task;
  const stageId = text(stage) || text(run.stage);
  const list = stageRunsOf(run);
  const wantVisit = Number.isInteger(Number(visit)) && Number(visit) > 0 ? Number(visit) : visitOf(run, stageId);
  const threadId = text(thread) || null;
  const jobId = text(job) || null;
  const treePath = treePathOf(tree);
  const matches = (entry) => text(entry.stage) === stageId && Number(entry.visit) === wantVisit;
  // An entry with no tree yet can be filled by any settle; one that names a DIFFERENT tree is another run's, and a
  // settle never stamps it. A thread or a job outranks this: a run lives in one tree, so the thread is the identity.
  const inTree = (entry) => !treePath || !treePathOf(entry.tree) || treePathOf(entry.tree) === treePath;
  const latest = (test) => {
    for (let i = list.length - 1; i >= 0; i -= 1) if (matches(list[i]) && test(list[i])) return i;
    return -1;
  };
  // Which entry the settle NAMES. Stage and visit alone is not enough: two attempts of one visit are two runs, and
  // matching on them alone stamped the critic's thread and job onto the drafter's entry. Prefer, in order: the run on
  // this thread (a repeat settle of the same run updates it), the run on this job, the newest entry for the visit that
  // nothing has claimed, and only then a new attempt. An entry whose thread or job is a DIFFERENT one is never
  // rewritten.
  let index = -1;
  if (threadId) index = latest((entry) => text(entry.thread) === threadId);
  if (index < 0 && jobId) index = latest((entry) => text(entry.job) === jobId);
  if (index < 0) {
    index = latest(
      (entry) =>
        !text(entry.status) &&
        (!threadId || !text(entry.thread) || text(entry.thread) === threadId) &&
        (!jobId || !text(entry.job) || text(entry.job) === jobId) &&
        inTree(entry),
    );
  }
  if (index < 0 && !threadId && !jobId) index = latest(inTree);
  if (index < 0) {
    // No entry runs this thread: the settle CREATES that attempt rather than stamping someone else's. The settle is
    // the moment the panel learned these facts, and an attempt that shared an id would make the next settle ambiguous.
    //
    // `at` is the run's START, and this call is not it. Writing the settle's own clock here made every run the ledger
    // had not seen begin claim a zero length - the entry's duration read 0 and an `interrupted` run was drawn as one
    // that never worked (row 79). A caller that knows the start hands `startedAt` in; one that does not leaves the
    // start unknown, which is a fact a reader can draw, rather than a stamp that is false.
    list.push({
      id: stageRunId(run.pipeline, stageId, wantVisit, nextAttemptOf(list, stageId, wantVisit)),
      stage: stageId,
      visit: wantVisit,
      at: text(startedAt) || null,
      thread: threadId,
      job: jobId,
      status: null,
      decision: null,
    });
    index = list.length - 1;
  }
  const next = { ...list[index] };
  if (thread !== null && thread !== undefined) next.thread = text(thread) || null;
  if (job !== null && job !== undefined) next.job = text(job) || null;
  if (status !== null && status !== undefined) {
    next.status = text(status) || null;
    next.settledAt = at || new Date().toISOString();
  } else if (at && !next.settledAt && next.status) {
    next.settledAt = at;
  }
  if (artifact !== undefined) next.artifact = artifact === null ? null : artifact;
  // The stage's own SELF-CHECK, run in the tree it wrote in (lib/pipeline-selfcheck.js). It is written by the same call
  // as the run so a reader sees the stage's status and the check that judged its output on one record, and it is
  // replaced wholesale like the artifact: a re-run's check is the one that describes the bytes now in the tree.
  if (selfCheck !== undefined) next.selfCheck = selfCheck === null ? null : isObject(selfCheck) ? { ...selfCheck } : selfCheck;
  if (tree !== undefined) next.tree = tree === null ? null : tree;
  if (decision !== undefined) next.decision = decision === null ? null : decision;
  if (commit !== undefined) {
    const sha = text(commit);
    // A settle that could not READ the tree's commit (no git, a tree that was deleted mid-pass) is not a stage that
    // settled at nothing: the entry's own record stands. Deleting it would erase the pin the aggregate merges by — a
    // fan-out's lane branch is the commit its stage run carries, so an unreadable settle must not drop it.
    if (sha) next.commit = sha;
    else if (!next.commit) delete next.commit;
  }
  // The aggregate a fan-out's join was handed: the ONE merge commit, its base and every lane's pin
  // (lib/pipeline-aggregate.js). It is written when the merge lands and before the join's agent starts, so the stage's
  // absence of a merge is what tells the driver the aggregate is still owed.
  if (merge !== undefined) next.merge = merge === null ? null : isObject(merge) ? { ...merge } : merge;
  // The stage's input manifest: every artifact instance it was handed, resolved against the tree when the start was
  // asked for. An array is the entries; `{ entries, dropped }` also carries the number the cap refused, so a manifest
  // that lost one says so instead of reading complete. Written by the same call as the entry, so a run and the inputs
  // it started with cannot come from two writes.
  if (inputs !== undefined) {
    const list = Array.isArray(inputs) ? inputs : isObject(inputs) && Array.isArray(inputs.entries) ? inputs.entries : [];
    next.inputs = list.map((entry) => (isObject(entry) ? { ...entry } : entry));
    const dropped = isObject(inputs) && Number(inputs.dropped) > 0 ? Number(inputs.dropped) : 0;
    if (dropped > 0) next.inputsDropped = dropped;
    else delete next.inputsDropped;
  }
  list[index] = next;
  return { ...task, [TASK_PIPELINE_FIELD]: putRuns(run, list) };
}

// A decision that is about the stage run the row is IN (a park, a start that was refused, a cap release).
export function recordStageDecision(task, decision, { stage = null } = {}) {
  return settleStageRun(task, { stage, decision });
}

// DOES THIS ROW OWE ITS ROUND'S ASSEMBLY?
//
// A round with a PARENT TREE lands from ONE branch: every stage run's commit cherry-picked onto the round's frozen
// base (the plan is lib/task-pipeline-drive.js `assemblyPlanOf`, the picks lib/pipeline-assembly.js). Until that
// branch is written, the round's work is spread over N stage branches and the row has nothing a landing step could
// push - so nothing may close the row. This is the fact the two NON-driver writers test before they settle anything:
// `queueMutate("state")` for a `done` an assistant's own turn (or a reader) presses, and `settleTasks` for the panel's
// own clock, which otherwise closes a row on a PR that reads MERGED. Row 51 of the 2026-11-09 round report is the
// defect: an agent turn closed a one-stage round whose only commit was on the stage tree, and the round never
// assembled.
//
// The DRIVER is the owner while the round is live, and it ends such a row itself, after it has seen the assembly on
// the record - so this answers false the moment the assembly for the round's frozen base exists, and the ordinary end
// (and every reader's Done press) works again.
//
// False for every row that is not a round with a parent tree: a record from before rounds existed has no parent tree
// to assemble, a fan-out's fork records a round whose join tree is already the one merge, and a row on no pipeline is
// nobody's round.
export function roundOwesAssembly(task) {
  const run = isObject(task) && isObject(task[TASK_PIPELINE_FIELD]) ? task[TASK_PIPELINE_FIELD] : null;
  const round = isObject(run && run.round) ? run.round : null;
  if (!round || !text(round.sha) || !text(round.parentPath)) return false;
  const assembly = isObject(run.assembly) ? run.assembly : null;
  if (assembly && text(assembly.commit) && text(assembly.base) === text(round.sha)) return false;
  // A round with nothing a pick could carry owes nothing: the same reading `assemblyPlanOf` makes when it answers
  // "no stage run of the round recorded a commit - there is nothing to assemble". A stage that settled without a
  // commit (a stub worker, a run that wrote nothing) is not a branch the landing step is missing.
  return stageRunsOf(run).some((entry) => text(entry.status) === "done" && text(entry.commit));
}

// ---- the two transitions that maintain `enteredAt` -----------------------------------------------------------------
// Returned tasks are new objects; a caller's record is never mutated under it. A blank id here is a programming error
// (the route validated it, or the bundle was checked before the write), so it throws rather than returning a refusal
// the way a READ of a bad stored record does.
export function assignPipeline(task, { pipeline, stage, enteredAt = new Date().toISOString(), route = null, enter = true } = {}) {
  const pipelineId = text(pipeline);
  const stageId = text(stage);
  if (!pipelineId || !stageId) throw new TypeError("assignPipeline needs a pipeline id and a stage id");
  const run = isObject(task) && isObject(task[TASK_PIPELINE_FIELD]) ? task[TASK_PIPELINE_FIELD] : null;
  // The same pipeline, moved by hand, is a new VISIT of the new stage — the ledger and the counts travel with the
  // record. A different pipeline is a new record: its visits and crossings describe a graph this one does not hold,
  // and carrying them across is how a cap from one pipeline would bound a loop in another.
  //
  // `enter: false` is the REPAIR path: the same pipeline and stage were pressed again because the stored stamp does
  // not compute. That is not an entry, so the visit count must not grow — a broken clock is not a second visit.
  const samePipeline = Boolean(run) && text(run.pipeline) === pipelineId;
  const visits = samePipeline ? { ...visitsOf(run) } : {};
  if (enter) visits[stageId] = (Number(visits[stageId]) || 0) + 1;
  else if (!Number.isInteger(visits[stageId]) || visits[stageId] < 1) visits[stageId] = 1;
  const next = { pipeline: pipelineId, stage: stageId, enteredAt, visits };
  if (samePipeline) {
    if (isObject(run.crossings)) next.crossings = { ...run.crossings };
    if (Array.isArray(run.stageRuns)) next.stageRuns = stageRunsOf(run);
    if (isObject(run.tree)) next.tree = { ...run.tree };
    // A fan-out's trees are the row's history: the per-stage trees it already cut and the base they were cut from.
    // Re-assigning the same pipeline is not a new workspace model, so they travel with the record exactly as the
    // ledger and the counts do - losing them would cut a second tree for every stage on the next pass.
    if (isObject(run.trees)) next.trees = { ...run.trees };
    // The ROUND is that same workspace model: it is what tells the driver a chain stage runs in its OWN tree, cut at
    // the round's frozen parent (`stageTreeLookup`, `lib/task-pipeline-tree.js`). Dropping it on a hand move sent the
    // next stage into the row's tree - the round's parent checkout - where it read and wrote a sibling's directory
    // (#876's proof: S162 ran in the round parent and its artifact resolved present:false). A move within one
    // pipeline does not end the round, so the record travels.
    if (isObject(run.round)) next.round = { ...run.round };
    if (isObject(run.fanout)) next.fanout = { ...run.fanout };
    if (Number(run[STAGE_RUNS_DROPPED]) > 0) next[STAGE_RUNS_DROPPED] = Number(run[STAGE_RUNS_DROPPED]);
  }
  if (text(route)) next.route = text(route);
  return { ...(isObject(task) ? task : {}), [TASK_PIPELINE_FIELD]: next };
}

// Enter another stage of the same pipeline. The clock is the ENTRY's, not the previous stage's: that is the whole
// point of the field, and copying `enteredAt` forward is how "3 days in stage" appears on work that started a minute
// ago.
//
// `via` names the handoff the row crossed to get here, if an edge was taken. The count of crossings is part of the
// SAME record and the SAME write: a loop's cap (lib/task-pipeline-drive.js rule 4) is only meaningful when the number
// it is compared against survived the restart that separated two passes, and a count kept anywhere else would.
export function enterStage(task, { stage, enteredAt = new Date().toISOString(), via = null, route = null } = {}) {
  const run = isObject(task) ? task[TASK_PIPELINE_FIELD] : null;
  if (!isObject(run)) throw new TypeError("enterStage needs a task that is already on a pipeline");
  const stageId = text(stage);
  if (!stageId) throw new TypeError("enterStage needs a stage id");
  const visits = { ...visitsOf(run) };
  visits[stageId] = (Number(visits[stageId]) || 0) + 1;
  const next = { ...run, stage: stageId, enteredAt, visits };
  const edge = text(via);
  if (edge) {
    const crossings = isObject(run.crossings) ? run.crossings : {};
    next.crossings = { ...crossings, [edge]: (Number(crossings[edge]) || 0) + 1 };
  }
  // The routing fingerprint is stamped on the ENTRY, beside the stamp that dates it (§7.5). A caller with nothing to
  // say about it leaves the stored one alone; a route of null means "entered before the fingerprint existed", which
  // the driver never treats as a mismatch.
  if (text(route)) next.route = text(route);
  return { ...task, [TASK_PIPELINE_FIELD]: next };
}
