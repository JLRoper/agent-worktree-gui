// One assistant's own task queue: the work THAT assistant is carrying, and the place another assistant (or the
// reader) can put work, change who owns it, or take it away.
//
// The queue is a NEW store for every assistant, #1 included: state/assistants/<id>/queue.json. There is no legacy
// layer, because there never was a queue — #1's queue is not a key in assistant.json and never was, so there is
// nothing to migrate and no second place for the same list. A single assistant's queue is a small JSON document
// beside its charter and its settings, and a reader who opens the directory sees everything that assistant
// remembers in one place.
//
// A task is {id, title, detail, state, owner, createdBy, createdAt, startedAt, doneAt, doneBy, thread, threads[],
// threadTrees{}, threadRuns{}, runAttempts[], project, worktree, files[], lane, laneAllow[], order, attempts, reason,
// hold, movedFrom[], runId, pipelineRun, waveId, abandoned, budget, panelSteer, selfLanded, loopSteers, deliverable,
// instanceReadback},
// plus `notice: true` on the one kind of row that is NOT work: a collision notice the panel files itself (queue row
// 1387, see `isNotice` below). `deliverable` and `instanceReadback` are the fourth landing shape (queue row 1775): a
// row whose work landed in a live INSTANCE says so in the first and records the named, re-checkable read-back in the
// second - see lib/landing-receipt.js for what the shape is and the done gate that reads it. `budget` is the run's
// wall-clock budget in seconds (queue row 915), absent
// for a row that names none - the cut then sends the panel's own default. `thread` is the legacy field every older
// queue file and every older reader already speaks, and it names the attempt the row is on NOW (the newest entry of
// `threads`), so a re-issued row hands a reader of that one field its live attempt instead of the first one that died
// (queue row 1189); `threads` is every agent that has carried it, first first, so a re-queued
// task keeps the console rows of the run that went before. `threadTrees` is the tree EACH of those threads ran in,
// `{ "<thread>": { path, project } }`, written at the link: `worktree` below moves with the newest run, so without it
// a stage run's tree is gone the moment the row moves. `runId` is the RUN the row is on NOW - the gateway's run
// id, or the panel's job id when the gateway gave none - and the running/stale verdict is derived from that run's
// status, because one thread can hold a dead attempt and a live retry at once (see the run section in ./queue-hold.js).
// `state` is one of queued | running | ready | parked | done; `abandoned` is a named decision recorded beside the row
// rather than a sixth stored word (see the model page, docs/queue-row-model.md). Everything else -
// stale, conflict - is DERIVED at read time from the job store and the scanned rows and is never written to the
// file: a running task whose thread has no live run reads STALE on every read while the file still says "running",
// and a queued task whose files touch those of a row a live job is working is still queued, just shown as skipped
// with the reason. A restored run reads unknown until the gateway answers and holds nothing, so it skips nothing
// either. Writing those flags would make a snapshot of the job store into state, and the next read would believe it
// after the run was gone.
//
// Two fields are new in this pass and both are about ORDER rather than autonomy. `hold` is the machine-readable half
// of a park ({kind, value, since}, see the hold section in ./queue-hold.js), and `lane` names the file two rows share so the digest can
// say which of them goes first. The panel renders that order; it never starts anything because of it.
//
// `laneAllow` is the ONE recorded exception to a lane. A lane is a refusal at the cut now (lib/spawn-check.js
// `laneRefusal`), not only an order in the digest: when another live job's row claims one of this row's files, a SPAWN
// for this row is refused. The exception names the file, the live holder row it was decided about, who allowed it, when
// and why, so a later reader can say who lifted the rule instead of finding a check that silently stopped firing.
//
// `order` is the READER's half of the same question: the place a card was dragged to, stored per task and applied as
// the tiebreak inside a state bucket (a bucket is the pane's running/queued/parked/done grouping, and it always wins
// over `order` — a dragged card cannot leave its section). It is optional, because every queue file written before
// the drag existed carries none: a row without one falls back to its id, which is the order the pane drew before.
//
// The cap is applied on the way IN and on the way OUT, exactly as ./store-file.js does for assistant.json: a cap
// that moves from one side to the other changes how much history a restart remembers, silently, in the one
// direction nobody notices until a restart reads less than the running process had. The rule here keeps the active
// work: when the file is over the cap the oldest DONE tasks go first, and only then the oldest active ones.
//
// The trim is why the ARCHIVE exists (see the archive block below `capTasks`): every DONE row that leaves the queue -
// closed here, dropped by the cap, or deleted - is written to queue-archive.json on the same write, with its id,
// title, closer, clock and reason. The cap still bounds the live queue at 200; it no longer bounds the record of what
// landed, which is what a wave, report or note names after the row is gone.
//
// This module owns the schema, the caps and the transitions. The Assistant owns the file path (resolved from its
// charter's directory) and the read-modify-write that journals and repaints; the route module owns HTTP. Nothing
// here touches the job store or git — the callers pass `isLive(thread)` and `rowFor(task)` in.
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reasonOf } from "./read.js";
// The file-claim comparison is shared with lib/spawn-check.js, which must not import this module back (this module
// imports the checks). One matcher, so the digest and the cut cannot disagree about what "the same file" means.
import { filesIntersect, intersectingFiles, normQueueFile } from "../queue-files.js";
// The exception's run identity, normalised the one way the lane checks read it (lib/lane-allow.js).
import { normLaneRuns } from "../lane-allow.js";
// The CUT RECEIPT (queue row 866): one object per row saying what its cut actually did - the tree, branch, run and
// thread when a worker started, or the refusal when none did. Its schema lives in lib/cut-receipt.js so the writer,
// the route and every reader normalise it the same way; this module only carries the field.
import { normCutReceipt } from "../cut-receipt.js";
// The run's wall-clock budget, in seconds (queue row 915): the row may name its own, and a SPAWN line may state one.
// One module answers what a budget is, so the schema, the grammar and the job store cannot disagree.
import { budgetRefusal, budgetSeconds } from "../run-budget.js";
import { LOOP_STEER_MEMORY } from "../run-budget-steer.js";
// THE FOURTH LANDING SHAPE (queue row 1775): a row whose deliverable is a live INSTANCE records a named, re-checkable
// read-back instead of a pull request. The model of that shape lives with the landing shapes (lib/landing-receipt.js),
// so the schema, the edit door and the done gate normalise it one way and cannot disagree about what a complete
// read-back is.
import { normDeliverable, normInstanceReadback, readbackMissing } from "../landing-receipt.js";
// EVERY TREE THE ROW PASSED THROUGH (queue row 956): `trees` is written at the cut and at the landing, and normalised
// by the same module both writers read. See ../row-trees.js.
import { normTrees, noteTree } from "../row-trees.js";
// EVERY ATTEMPT A CUT MADE ON THE ROW (queue row 1201): `runAttempts` is the one list of (thread, tree, branch, run,
// at) a cut appends in the same write that links the run, and `attemptsFor` is the read that merges it with what the
// older fields can still prove. See ../row-attempts.js.
import { attemptsFor, normRunAttempts, noteAttempt, presentAttempts } from "../row-attempts.js";

// The read model - the derived flags, the lanes, the counts and the digest - lives in ./queue-read.js (the first
// cut of the module-separation card for this file). Its four public names are re-exported here so every import
// site and test keeps reading this path, and the private helpers this module and the read model both use are
// imported back from it rather than exported twice.
import { clip, nowIso, parseReviewPr } from "./queue-read.js";
// A ROW'S RECORDED LANDING (queue row 1749): `reviewPr` is the field the done gate reads, and the edit door accepts it
// in the three spellings a caller sends - a ref, a bare number (resolved against the row's own repository) and the PR's
// URL. `prRefOf` reads all three; the door resolves the ref before the pure write, so the stored value is always the
// one shape every reader already understands.
import { normaliseRepoName, prRefOf } from "../landing-receipt.js";
// The ONE vocabulary a row's stated kind is checked against, so a row cannot name a tree kind the cut does not speak.
import { BRANCH_KINDS } from "../branch-kind.js";
export { decorateTasks, parseReviewPr, queueCounts, queueDigest, settleTasks, taskFacts } from "./queue-read.js";

// The run, hold and order half - which run is carrying a row, what a park is waiting on and where the reader put
// its card - lives in ./queue-hold.js (the second and last cut of the module-separation card for this file). Its 21
// public names are re-exported here so every import site and test keeps reading this path, and the two private
// helpers this module's schema and edits still read (`normLane`, `normOrder`) are imported back rather than
// re-exported, so the public surface is unchanged.
import { TASK_BUCKET, holdState, holdTaskId, normAbandoned, normCarriedKey, normHold, normLane, normOrder, normProject, normRunId, normWaveAdvance, normWaveId } from "./queue-hold.js";
export { TASK_BUCKET, WAVE_ADVANCE_ACTIONS, byQueueOrder, holdIsTestable, holdState, holdTaskId, normAbandoned, normCarriedKey, normHold, normProject, normRunId, normWaveAdvance, normWaveId, orderOf, roundLiveness, roundRuns, runIdOfJob, runLiveness, runOfTask, staleReason, waveAdvanceOf } from "./queue-hold.js";

export const QUEUE_VERSION = 1;
// What a task's marker means: ○ queued, ● running, ◎ ready, ⏸ parked, ✓ done, ✕ abandoned. `stale` and `conflict` are
// not states - they are what a reader is told about a task that is still in one of these. READY is the row whose work
// is finished and whose branch is pushed with an open, mergeable pull request: it is waiting on a reviewer, not on a
// run, and the settle moves it on to done when the PR reads MERGED.
//
// ABANDONED IS A CLOSED STATE WITH A REQUIRED REASON (queue row 1779). It is the word for work that a person DROPPED -
// not landed, not waiting, not to be picked up again - and it is the opposite end of `done`: `done` says a landing is
// behind the row, `abandoned` says there is none and there never will be. That is why the reason is required and
// refused by name without one: the only record such a row has is the sentence that decided it. The row's `abandoned`
// marker is stamped in the same write, so a wave gate that reads authorship (`lib/wave-lanes.js`) counts it closed
// exactly as it counts one a person recorded through the edit door.
export const TASK_STATES = ["queued", "running", "ready", "parked", "done", "abandoned"];
export const TASK_OPEN = ["queued", "running", "ready", "parked"];
// THE STATE WORD IS THE FILE'S OWN, AND A READ DOES NOT DECIDE IT (queue row 1781).
//
// `pickTask` used to hand back `queued` for a stored word outside the six, which is the pane's defect (row 1780) one
// layer lower: the store rewrote the word BEFORE the pane saw it, so a seventh state added later would have been
// laundered into waiting work at the source and the pane's honest `unknown (<the word>)` marker could never appear.
// The row is the reader's or a script's statement about itself, and a read that answers a question it cannot answer
// with the one word that promises a run is a store that lies by default.
//
// SO AN UNKNOWN WORD IS KEPT EXACTLY AS IT IS STORED: trimmed and clipped to an identifier, never mapped onto one of
// the six. It is neither open nor closed - it is absent from TASK_OPEN, from TASK_BUCKET, from every state's count and
// from the settle - so nothing in the panel acts on the row, the pane draws it as UNKNOWN with the word quoted, and the
// reader can move it into a real state through the one door that writes one (`setTaskState`). That is the quarantine,
// and it is explicit: the word is preserved, its name is readable, and no state is claimed on its behalf.
// ITS OWN COUNT IS THE ONE EXCEPTION (queue row 1784): `queueCounts` counts it in an `unknown` bucket so the buckets sum
// to the total, which is a count OF the quarantine, not a state claimed for it.
//
// QUARANTINED INTO A SEVENTH `unknown` STATE was the other way, and it is refused here: every consumer that switches
// on a state (TASK_BUCKET, TASK_OPEN, the settle, the archive, the digest, the counts, the wave lanes) would have to
// learn a word that means "nobody knows", and a consumer that missed it would file the row as closed work - the same
// lie as `queued`, pointing the other way. The pane already draws the marker without a state to switch on.
//
// AN ABSENT (OR EMPTY) STATE IS NOT A WORD: no seventh spelling, no rewriting. It is the field's own default, which is
// the word `addTask` writes for every row the panel files, so a hand-written file with no state reads as the queue's
// schema has always read it. Measured across the four live queues on 2026-12-31: 605 rows, 0 outside the six and 0
// with no state at all, so this branch is a hand-edit's default rather than a case the panel produces.
export const TASK_STATE_MAX = 40;
/** Is this word one the door writes? False for a word outside the six, and false for no word at all. */
export const isTaskState = (word) => TASK_STATES.includes(String(word ?? "").trim());
/**
 * One stored state as the store hands it back: the caller's own word, or the schema's default when the file carries
 * none. Never a word substituted for the one on disk - see the block above.
 */
export const taskStateWord = (raw) => clip(String(raw ?? "").trim(), TASK_STATE_MAX) || "queued";
// The states a READER may write through `setTaskState`. READY is the panel's own verdict: a reader pressing it would
// claim a push, a PR and a mergeable read the panel never made, so the one transition it cannot write is this one.
export const TASK_READER_STATES = ["queued", "running", "parked", "done", "abandoned"];
export const TASK_CAP = 200;
export const TASK_TITLE_MAX = 200;
export const TASK_DETAIL_MAX = 4000;
export const TASK_REASON_MAX = 600;
export const TASK_FILE_MAX = 300;
export const TASK_FILES_MAX = 40;
export const TASK_THREAD_MAX = 120;
export const TASK_THREADS_MAX = 20;
// The id of the RUN a row is on, not only the thread it is on. A gateway run id is `run_` and eight hex digits, and
// a store row the gateway never gave one carries the panel's own job id (eight hex) instead; the cap is generous so a
// hand-written file cannot paste a paragraph here, and short enough that the field stays an identifier.
export const TASK_RUN_MAX = 120;
export const MOVED_MAX = 20;
// A park's machine-readable half (see the hold section below) and the name of the lane a row shares with its peers.
// `permission` is the sixth kind: a row parked on a permission record (lib/remote-writes.js) that is waiting for the
// reader's answer. It is testable against the record's own state - pending holds the row, a deny or an expiry releases
// it - which is what lets an answered or abandoned card move the row instead of leaving it parked on nothing.
export const TASK_HOLD_KINDS = ["thread", "job", "task", "path", "permission", "manual"];
export const TASK_HOLD_VALUE_MAX = 300;
export const TASK_LANE_MAX = 200;
// A task's project is a NAME, not a path — the card's meta line has room for one short word beside the files, and a
// path there is what would push them off it. Long enough for a real directory name, short enough to never wrap alone.
export const TASK_PROJECT_MAX = 60;
// The wave a task belongs to (lib/waves.js): an OPAQUE id the task names, never a group joined by its path, branch or
// lane. The cap keeps it an identifier; a value beyond it is clipped, which leaves it unresolved rather than dropped.
export const TASK_WAVE_MAX = 120;
// The initiative a task is filed under, DERIVED from its wave (lib/wave-initiative.js). It is the same kind of opaque
// id as a wave's: stored when the task's wave membership is written, at the same cap, and absent on every row no wave
// has named yet - which is why a read derives one rather than treating absence as "no initiative".
export const TASK_INITIATIVE_MAX = 120;
// The key of the turn line that filed a row: `<turn id>|<kind>|<index>`, which is a uuid8, a word and a small
// number — about forty characters. The cap is generous only so a hand-written file cannot paste a paragraph here.
export const TASK_CARRIED_KEY_MAX = 120;
// A recorded overlap exception: who allowed this row to share one file with ONE live holder row, when, and why. It is
// a list because one row can be allowed against more than one file (and, over time, more than one holder), and each
// entry names the holder it was decided about - an exception is a decision, not a blanket waiver.
export const TASK_LANE_ALLOW_MAX = 8;
export const TASK_LANE_ALLOW_BY_MAX = 80;
export const TASK_LANE_ALLOW_REASON_MAX = 200;
// The digest's own default, and the ceiling a hand-edited file cannot exceed. Both are assistant settings too
// (config.js's DEFAULTS), so the page and a preamble read the same numbers.
export const DIGEST_SIZE_DEFAULT = 5;
export const DIGEST_SIZE_MAX = 20;
export const SWEEP_EVERY_DEFAULT = 1;
export const SWEEP_EVERY_MAX = 20;

/** Where one assistant's queue lives, relative to the state directory (beside its charter and settings). */
export const queueRelFor = (id) => path.join("assistants", String(id || ""), "queue.json");
/** The absolute file for one assistant's queue. */
export const queuePathOf = (stateDir, id) => path.join(String(stateDir || ""), queueRelFor(id));

// One comparable form for a file a task claims. The matcher lives in lib/queue-files.js because lib/spawn-check.js
// compares the same claims and cannot import this module back; these names stay exported here so every existing
// import site keeps reading them from the queue.
export { filesIntersect, intersectingFiles, normQueueFile };
const normQueueFiles = (list) => {
  const src = Array.isArray(list) ? list : String(list ?? "").split(/[,\n\r]+/);
  const out = [];
  const seen = new Set();
  for (const raw of src) {
    const file = normQueueFile(raw);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    out.push(clip(file, TASK_FILE_MAX));
    if (out.length >= TASK_FILES_MAX) break;
  }
  return out;
};

// WHAT TREE A ROW'S WORK NEEDS, normalised against the ONE vocabulary the cut speaks (lib/branch-kind.js
// `BRANCH_KINDS`): a word the record can carry, or null. A misspelt or invented word is null, not a guess - the cut it
// feeds records `statedKind: null` and derives the kind itself, which is the honest reading of "this row said nothing
// usable". The row is the reader's own statement, so this only narrows the spelling; it never picks between kinds.
export const normTaskKind = (raw) => {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  return BRANCH_KINDS.includes(v) ? v : null;
};

// THE PANEL'S NOTICE, the one kind of row that is not work (queue row 1387).
//
// A row the collision flow files is a NOTICE: lib/collision-flow.js `queueRowsFor` writes the pair's two trees and the
// files they share into each owning assistant's queue, and `rulingRowsFor` does the same for a priority order. The
// notice recruits no agent and cuts no tree, so it carries no thread, no worktree and no run - and closing it, which
// is the stand-down its own detail asks for, is an ANSWER rather than a landing. Left in plain `done` the queue's done
// count reads it as delivered work: measured on the live store on 2026-12-22, 114 of its 534 closed rows were notices,
// which is what made row 1378 read DONE with no agent, no tree and no price.
//
// THE SHAPE IS A FLAG ON THE ROW, NOT A SIXTH STATE. `state` is the five-word machine every reader switches on -
// TASK_STATES, TASK_BUCKET, the settle, the archive, the digest's sections, the Initiatives fold - and a sixth
// terminal word would have to be taught to every one of them; a consumer that missed it would read a closed row as
// open forever. The flag leaves "closed" exactly where it is and adds WHICH KIND of closed, so the counters can say
// landed and closed notice apart while a row that files no notice reads exactly as it did.
//
// IT SURVIVES A RELOAD because it is written in the queue file, and a row filed before the field existed is read
// through its own `carriedKey`: `filingKey` writes `collision:<hash>:<assistant>` and `collision-rule:<hash>:...`, the
// same prefix `lib/collision-detect.js` already uses to keep a notice from being read as the task a tree is working.
// So no old file has to be rewritten, and no settled pair - which files no notice at all - is touched by any of this.
const PANEL_NOTICE_KEY = /^collision(-rule)?:/i;

/** Is this row a notice the panel filed (a collision or a ruling) rather than work someone is carrying? */
export const isNotice = (t) =>
  Boolean(t) && (t.notice === true || PANEL_NOTICE_KEY.test(String(normCarriedKey(t.carriedKey) || "")));

// A REVIEW ROW'S WATCHED PR, as `<owner>/<repo>#<n>`: the one field that makes a review row's done the reviewed
// PR instead of its own tree (lib/assistant/queue-read.js `settleTasks`). A value that is not that shape is null, not
// a half ref: the settle reads "no PR named" from it, which is the same answer a row without the field gives. This is
// the SCHEMA's reader (a hand-edited file must survive a read); the EDIT DOOR does not store through it - it resolves
// the caller's value with `resolveReviewPr` and refuses one it cannot read (queue row 1749).
const normReviewPr = (raw) => parseReviewPr(raw)?.ref || null;

/**
 * THE `reviewPr` AN EDIT IS HELD TO (queue row 1749), resolved to the ONE shape every reader stores: `<owner>/<repo>#<n>`.
 *
 * `reviewPr: 1835` used to normalize to `null` - a write that answered ok and stored nothing - so the field the gate's
 * own refusal tells an author to set was the one field an assistant could not set (measured on row 1735: the row still
 * read `reviewPr None` after the edit answered ok). All three spellings are read here, and a bare number borrows the
 * row's own repository (`repo`, the caller's read of the row's tree). A number with no repository to read it in, and a
 * value that names no pull request at all, are REFUSED by name rather than dropped: the edit wrote nothing, and the
 * sentence says which shape to send.
 * @returns {{ok: true, ref: string|null}|{ok: false, error: string}}
 */
export function resolveReviewPr(value, { repo = null } = {}) {
  if (value === null || value === "") return { ok: true, ref: null };
  const read = prRefOf(value);
  if (!read) {
    return {
      ok: false,
      error:
        `a reviewPr is a pull request, and ${JSON.stringify(value)} is not one this door can read - send <owner>/<repo>#<n>, ` +
        `a bare PR number for a row whose tree names its repository, or the PR's URL; the edit wrote nothing`,
    };
  }
  if (read.ref) return { ok: true, ref: read.ref };
  const name = normaliseRepoName(repo);
  if (!name) {
    return {
      ok: false,
      error:
        `the reviewPr ${JSON.stringify(value)} is a bare pull request number, and this row's tree names no repository to read ` +
        `it in - send <owner>/<repo>#${read.number} instead; the edit wrote nothing`,
    };
  }
  return { ok: true, ref: `${name}#${read.number}` };
}

// THE PR A ROW WAS REBUILT BY (queue row 1779), and the REPOSITORY IT LIVES IN (queue row 1812).
//
// A row whose own PR was closed unmerged names the PR that DID carry the work here, and the close guard judges it by
// the same receipt rule (lib/landing-receipt.js `doneReceiptRefusal`). Since row 1812 it is stated in the ONE spelling
// a validator can read on its own - `<owner>/<repo>#<n>` - because a bare number has to borrow the row's repository,
// and a row whose tree is gone (settled, reaped, or never cut) had none to lend: its evidence could not be read at all,
// and a ref the schema did not know was dropped in silence, which closed such a row with NO proof. A bare number and a
// PR URL are still read - the door resolves them to the ref when the row records a repository - so nothing an author
// could already write is refused, and a number with no repository to borrow is kept as the number it is (judged in the
// row's repository, or refused with the ambiguity sentence when there are two).
export const normSupersededBy = (raw) => {
  if (raw == null || raw === "" || raw === false) return null;
  const read = prRefOf(raw);
  if (read && read.ref) return read.ref;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
};

/**
 * THE `supersededBy` AN EDIT IS HELD TO, resolved to the shape every reader stores - the ref when a repository is
 * known, the number when none is (queue row 1812).
 *
 * `reviewPr` REFUSES a bare number with no repository because storing nothing and answering ok was the defect (row
 * 1749). `supersededBy` is not that case: a bare number IS storable, and the gate can still judge it in the row's own
 * repository or refuse it with the sentence that names the ambiguity. So the number is kept, and what the door adds is
 * the ref - the evidence that carries its own repository, which is what a row with no tree needs.
 * @returns {{ok: true, ref: string|number|null}|{ok: false, error: string}}
 */
export function resolveSupersededBy(value, { repo = null } = {}) {
  if (value === null || value === "") return { ok: true, ref: null };
  const read = prRefOf(value);
  if (!read) {
    return {
      ok: false,
      error:
        `a supersededBy is a pull request number or an <owner>/<repo>#<n> ref, and ${JSON.stringify(value)} is neither this door can read - ` +
        `send <owner>/<repo>#<n>, a bare PR number, or the PR's URL; the edit wrote nothing`,
    };
  }
  if (read.ref) return { ok: true, ref: read.ref };
  const name = normaliseRepoName(repo);
  return { ok: true, ref: name ? `${name}#${read.number}` : read.number };
}


// The settle's LAST READ of that PR, written with the row: `{pr, state, headSha}`. Derived, never decided by a
// person - the edit door does not take it - and absent on every row that is not waiting on a review. A record that
// cannot name its ref is dropped rather than half-kept, so a later compare reads "no wait recorded".
const normReviewWait = (raw) => {
  const v = raw && typeof raw === "object" ? raw : null;
  if (!v) return null;
  const ref = parseReviewPr(v.pr);
  if (!ref) return null;
  return {
    pr: ref.ref,
    state: String(v.state || "").trim().toUpperCase() || null,
    headSha: String(v.headSha || "").trim() || null,
  };
};

// THE PANEL'S OWN STEER to the run carrying a row, written once per run by lib/run-budget-steer.js and never by a
// person: `{kind, at, runId, pr|budgetSeconds|commitSeconds|calls+cap+left, by}`. It exists for three readers at once -
// the rule that must not steer the same run twice, the row's detail, and a later settle or report that asks what the
// panel told the run and when. A record with no kind or no run id is dropped rather than half-kept: a steer nobody can
// key to a run is not evidence that the run was told anything.
//
// THE KINDS ARE A LIST, NOT A GUESS: a kind this reader does not know is dropped, which is what stops a row full of
// junk from silencing the once-per-run guard. Every kind lib/run-budget-steer.js can write belongs here - the cap
// reserve (queue row 1711) is the third, and a record of it that did not survive this read would let the panel steer
// the same run on every pass.
const PANEL_STEER_KINDS = new Set(["merged", "budget", "cap"]);
const normPanelSteer = (raw) => {
  const v = raw && typeof raw === "object" ? raw : null;
  if (!v) return null;
  const kind = String(v.kind || "").trim().toLowerCase();
  if (!PANEL_STEER_KINDS.has(kind)) return null;
  const runId = String(v.runId || "").trim();
  if (!runId) return null;
  const number = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : null);
  const seconds = (x) => (Number.isFinite(Number(x)) && Number(x) >= 0 ? Math.round(Number(x)) : null);
  return {
    kind,
    runId,
    at: v.at && Number.isFinite(Date.parse(String(v.at))) ? new Date(String(v.at)).toISOString() : null,
    pr: number(v.pr),
    budgetSeconds: seconds(v.budgetSeconds),
    budgetSource: String(v.budgetSource || "").trim() || null,
    commitSeconds: seconds(v.commitSeconds),
    // The cap reserve's own figures: the calls spent, the cap they were spent against, and the calls that were left
    // for the close. Kept on the record so a reader can say WHICH pass of the budget the run was told at.
    calls: Number.isFinite(Number(v.calls)) && Number(v.calls) >= 0 ? Number(v.calls) : null,
    cap: number(v.cap),
    left: Number.isFinite(Number(v.left)) && Number(v.left) >= 0 ? Number(v.left) : null,
    reserve: number(v.reserve),
    by: String(v.by || "").trim() || "panel",
  };
};

// THE ROW LANDED ITSELF: its PR read MERGED while the run was still going, so the panel stopped the run. `{at, runId,
// pr, state, by}`. Only a MERGED record is kept: the field claims a landing, and a record that cannot say so is not
// a record of one. Absent on every row that has not landed itself, and on every file written before the field
// existed, which reads as "not recorded" rather than as "still working".
const normSelfLanded = (raw) => {
  const v = raw && typeof raw === "object" ? raw : null;
  if (!v) return null;
  const runId = String(v.runId || "").trim();
  const state = String(v.state || "").trim().toUpperCase();
  if (!runId || state !== "MERGED") return null;
  const n = Number(v.pr);
  return {
    at: v.at && Number.isFinite(Date.parse(String(v.at))) ? new Date(String(v.at)).toISOString() : null,
    runId,
    pr: Number.isFinite(n) && n > 0 ? n : null,
    state,
    by: String(v.by || "").trim() || "panel",
  };
};

// THE ROW'S OWN RECORD OF ITS WAVE'S FILING (queue row 1198): `{state, initiative, requestId, at, by}`. The cut writes
// `asked` when the reader's initiative tier puts the attach on a permission card, and `attached` when the answer files
// it; the queue READ resolves a still-`asked` record against the permission store, so a deny or an expiry shows on the
// row without a second write. It is evidence, not a decision: no edit door takes it, and a record that names no
// initiative or no known state is dropped rather than half-kept.
export const TASK_FILING_STATES = ["asked", "attached", "denied", "expired"];
const normInitiativeAttach = (raw) => {
  const v = raw && typeof raw === "object" ? raw : null;
  if (!v) return null;
  const state = String(v.state || "").trim().toLowerCase();
  const initiative = String(v.initiative || "").trim();
  if (!TASK_FILING_STATES.includes(state) || !initiative) return null;
  const requestId = String(v.requestId || "").trim();
  return {
    state,
    initiative: clip(initiative, TASK_INITIATIVE_MAX),
    requestId: requestId ? clip(requestId, TASK_RUN_MAX) : null,
    at: v.at && Number.isFinite(Date.parse(String(v.at))) ? new Date(String(v.at)).toISOString() : null,
    by: String(v.by || "").trim() || null,
  };
};

// THE PANEL'S LOOP STEERS, one record per run and repeated input (row 1108, lib/run-budget-steer.js `loopSteerFor`).
// A separate list from `panelSteer` because the dedupe key is the run AND the call: the same repeated input is steered
// once, a second loop in the same run is still answered, and a loop steer never consumes the merged or budget record
// that is owed to the run as a whole. A record without a run id or a call key is dropped rather than half-kept - a
// steer nobody can key to a run and an input is not evidence that the run was told anything - and the list is bounded
// to the same LOOP_STEER_MEMORY the writer uses, so a row read on every pass cannot grow without limit.
const normLoopSteers = (raw) => {
  const src = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const out = [];
  for (const entry of src) {
    if (!entry || typeof entry !== "object") continue;
    const runId = String(entry.runId || "").trim();
    const key = String(entry.key || "").trim();
    if (!runId || !key) continue;
    const count = Number(entry.count);
    const record = {
      kind: "loop",
      at: entry.at && Number.isFinite(Date.parse(String(entry.at))) ? new Date(String(entry.at)).toISOString() : null,
      runId,
      key,
      tool: clip(String(entry.tool || ""), 60),
      count: Number.isFinite(count) && count > 0 ? Math.round(count) : null,
      argument: clip(String(entry.argument || ""), 140),
      by: String(entry.by || "").trim() || "panel",
    };
    // The same run and input replaces the earlier record rather than repeating it.
    const dup = out.findIndex((r) => r.runId === runId && r.key === key);
    if (dup >= 0) out[dup] = record;
    else out.push(record);
  }
  return out.slice(-LOOP_STEER_MEMORY);
};

// One recorded overlap exception, normalised. An entry without a file and a person who allowed it is dropped: the
// whole point of the record is that a later reader can say who lifted the lane rule and for which file. `holder` is
// the row the decision was made about; `runs` is every name the holder's RUN is known by (the gateway's `run_...` and
// the panel's job id), so ONE entry covers a batched run's every row and no check can name a holder identity the
// record never held (queue row 1306, lib/lane-allow.js). A hand-written entry may leave both out, and then it covers
// any holder on that file - which is weaker than one the panel records, not a second kind of rule.
export const normLaneAllows = (raw) => {
  const src = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const out = [];
  for (const entry of src) {
    if (!entry || typeof entry !== "object") continue;
    const file = normQueueFile(entry.file);
    const by = clip(String(entry.by || "").trim(), TASK_LANE_ALLOW_BY_MAX);
    if (!file || !by) continue;
    const holder = Number(entry.holder);
    out.push({
      file: clip(file, TASK_FILE_MAX),
      holder: Number.isFinite(holder) && holder > 0 ? holder : null,
      // `runs` is the identity the checks compare; `runId`/`jobId` are read from an entry written before it existed.
      runs: normLaneRuns(entry.runs ?? entry.runIds ?? [entry.runId, entry.jobId].filter(Boolean)),
      by,
      at: entry.at && Number.isFinite(Date.parse(String(entry.at))) ? new Date(String(entry.at)).toISOString() : null,
      reason: clip(String(entry.reason || "").trim(), TASK_LANE_ALLOW_REASON_MAX),
    });
    if (out.length >= TASK_LANE_ALLOW_MAX) break;
  }
  return out;
};

// The threads that have carried one task, FIRST one first: `threads` is the history and the LAST entry is the run
// carrying the task NOW. `thread` is the legacy field every older reader and every queue file written before `threads`
// existed still speaks, so it names the CURRENT attempt — the same last entry — which is what makes a re-issued row
// read as its live attempt for a reader that only ever looks at that field (queue row 1189). A record with no
// `threads` at all reads as the one-element list its `thread` names, and a `thread` the list does not carry is
// appended: the field is the current attempt, so it belongs at the current end, never at the first one.
// Duplicates are dropped, because a task whose thread was re-edited must not grow a sub-row for the same agent twice.
const normThreads = (legacy, list) => {
  const out = [];
  const add = (v) => {
    const s = clip(String(v ?? "").trim(), TASK_THREAD_MAX);
    if (!s || out.includes(s)) return;
    out.push(s);
    // The cap keeps the NEWEST entry, never the first twenty. The last thread is the run carrying the task NOW
    // (`currentThread`), so a cap that refused it froze `currentThread` on the 20th for the rest of the row's life:
    // the 24-stage run recorded 24 threads on a row capped at 20, and 19 stage runs settled on `loop-20` — a job
    // that had already finished — while the worker those stages actually had was still running. The FIRST entry stays
    // first (it is the thread the row was cut on, and `roundRuns` reads it as the row's own), so the entry dropped is
    // the oldest of the LATER ones.
    if (out.length > TASK_THREADS_MAX) out.splice(1, 1);
  };
  for (const v of Array.isArray(list) ? list : []) add(v);
  add(legacy);
  return out;
};

/** Every agent that has carried one task, first first; the LAST entry is the run carrying it now. */
export const taskThreads = (t) => normThreads(t?.thread, t?.threads);

// WHICH TREE EACH AGENT RAN IN. A task keeps ONE `worktree`, and a later link moves it - a pipeline stage's run is
// cut in its own tree, and the moment the row moves the tree before it is gone. Without a record per thread the card
// cannot say where an agent worked, and the only other link (the job store) keeps 80 conversations, so a stage run
// from last week is untraceable. `{ "<thread>": { path, project } }` is written at the link, additive and keyed by the
// thread, and it is dropped for threads the record no longer carries - the map cannot outlive the list it describes.
// An entry with no path is dropped: a thread whose tree nobody wrote down has NOTHING recorded, which is a different
// answer from a path, and the card draws nothing rather than a guess.
const normThreadTrees = (value, threads) => {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!src) return undefined;
  const known = new Set(threads);
  const out = {};
  for (const [thread, rec] of Object.entries(src)) {
    const th = String(thread ?? "").trim();
    if (!th || !known.has(th) || !rec || typeof rec !== "object") continue;
    const where = String(rec.path ?? "").trim();
    if (!where) continue;
    const project = normProject(rec.project);
    out[th] = project ? { path: where, project } : { path: where };
  }
  return Object.keys(out).length ? out : undefined;
};

/** The tree one task recorded for each of its threads, keyed by thread; absent when nothing was ever written. */
export const taskThreadTrees = (t) => normThreadTrees(t?.threadTrees, taskThreads(t));

// WHICH RUN EACH AGENT WAS LINKED FOR. `threads` is the history and `threadTrees` says where each agent worked; neither
// says WHICH RUN an agent was, and a row that is no longer running has no live run to resolve that against - its newest
// LINK can be a cancelled duplicate added after the run ended, and every reader that had only the list named it (queue
// row 1193). `{ "<thread>": "<runId>" }` is written at the link, additive and keyed by the thread, and an entry is
// dropped for a thread the record no longer carries - the map cannot outlive the list it describes, exactly as
// `threadTrees` cannot. A link that names no run writes nothing rather than an empty claim.
const normThreadRuns = (value, threads) => {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!src) return undefined;
  const known = new Set(threads);
  const out = {};
  for (const [thread, run] of Object.entries(src)) {
    const th = String(thread ?? "").trim();
    const id = normRunId(run);
    if (!th || !known.has(th) || !id) continue;
    out[th] = id;
  }
  return Object.keys(out).length ? out : undefined;
};

/** The run each agent on one task was linked for, keyed by thread; absent when nothing was ever written. */
export const taskThreadRuns = (t) => normThreadRuns(t?.threadRuns, taskThreads(t));

/**
 * EVERY ATTEMPT THE ROW RECORDS, oldest first, each with its run's own status from the job store (queue row 1201).
 *
 * One read for the card, the digest and every reconciliation: the stored `runAttempts` list, merged with what the
 * older fields still prove - a `cut` receipt whose thread `threads` never carried is the attempt a keyless cut made
 * before the field existed, and a row written before it existed reads exactly as it did plus that receipt.
 * `jobs` is the store's list; a caller without one gets the attempts with no status and nothing lives.
 */
export const taskAttempts = (t, { jobs = null, isLive = null } = {}) =>
  attemptsFor(
    {
      threads: taskThreads(t),
      threadTrees: taskThreadTrees(t) || {},
      threadRuns: taskThreadRuns(t) || {},
      cut: normCutReceipt(t?.cut),
      runAttempts: normRunAttempts(t?.runAttempts),
    },
    isLive ? { jobs, isLive } : { jobs },
  );


/** An initiative id as the queue stores it: trimmed, capped, and null for absent or empty. */
export const normInitiativeId = (raw) => {
  const s = String(raw ?? "").trim();
  return s ? clip(s, TASK_INITIATIVE_MAX) : null;
};

/** The thread whose run carries the task NOW — the newest agent on the record, or null for a task nobody has run. */
export const currentThread = (t) => taskThreads(t).at(-1) || null;

/**
 * The agent the row's OWN run was linked on, or null when the record cannot say.
 *
 * `currentThread` is the newest LINK, which is the attempt a row was last handed - not necessarily the attempt it is
 * on: a cancelled duplicate linked after a run ended is newer and dead. This is the other half, read from the record
 * alone (`threadRuns`), so it answers on a DONE row, where there is no live run to resolve against (queue row 1193).
 */
export const threadOfRun = (t) => {
  const run = normRunId(t?.runId);
  if (!run) return null;
  for (const [thread, id] of Object.entries(taskThreadRuns(t) || {})) if (id === run) return thread;
  return null;
};

/**
 * One task, normalised. A record without an id or a title is dropped rather than trusted: the file is hand-editable,
 * and a task nobody can name is a task nobody can act on.
 *
 * THE STATE IS READ, NOT DECIDED (queue row 1781): the word on disk is handed back as it is, and a word outside the
 * door's six stays that word - `taskStateWord` above says why at length. The pane marks such a row UNKNOWN and quotes
 * it; the store never answers "queued" on a word it does not know. Only a file that carries NO state at all reads as
 * the schema's default, because no word was written there for a read to preserve or to rewrite.
 */
export function pickTask(raw) {
  const t = raw && typeof raw === "object" ? raw : null;
  if (!t) return null;
  const title = clip(String(t.title ?? "").trim(), TASK_TITLE_MAX);
  if (!title) return null;
  const id = Number.isFinite(Number(t.id)) && Number(t.id) > 0 ? Number(t.id) : null;
  if (!id) return null;
  const state = taskStateWord(t.state);
  const movedFrom = Array.isArray(t.movedFrom)
    ? t.movedFrom
        .filter((m) => m && typeof m === "object" && String(m.to || "").trim())
        .map((m) => ({
          from: String(m.from || "").trim() || null,
          to: String(m.to || "").trim(),
          by: String(m.by || "").trim() || null,
          at: m.at || null,
        }))
        .slice(-MOVED_MAX)
    : [];
  // One list, one legacy field: `threads` is the whole run history (first first) and `thread` is the field every older
  // reader reads. The field names the attempt the row is on NOW — the last entry — so a running row hands a reader
  // that knows only `thread` its live attempt, and a done row the attempt that finished (queue row 1189). A hand-edited
  // file that carries only one of the two still reads as both.
  const threads = normThreads(t.thread, t.threads);
  // ONE READ OF THE KEY: it is the identity of the turn line that filed the row and, on a row filed before the
  // `notice` field existed, the marker that still says the row is a notice (`isNotice` above).
  const carriedKey = normCarriedKey(t.carriedKey);
  return {
    id,
    title,
    detail: clip(String(t.detail ?? ""), TASK_DETAIL_MAX),
    state,
    owner: String(t.owner || "").trim() || null,
    createdBy: String(t.createdBy || "").trim() || null,
    createdAt: t.createdAt || null,
    // The turn line that filed this row, when an assistant's QUEUE line did: `<turn id>|queue|<index>`. It is
    // written at file time and asked for by every later read of that line (see `addTask`), because the panel's
    // mark of which turns it has harvested is a 50-id window that ages out — and this does not. Absent on every
    // row a reader filed, and on every row written before the field existed, so no file has to be migrated.
    carriedKey,
    // A NOTICE, WRITTEN ON THE ROW (queue row 1387): `true` on a row the collision flow filed - a collision notice or
    // a ruling - and ABSENT on every row that is work. Absent rather than false so the flag is one word in the file it
    // describes and a queue holding no notice is not rewritten by it. `state` still says closed; this says which KIND
    // of closed, which is what the counters read (lib/assistant/queue-read.js `queueCounts`).
    ...(isNotice({ notice: t.notice === true, carriedKey }) ? { notice: true } : {}),
    startedAt: t.startedAt || null,
    doneAt: t.doneAt || null,
    doneBy: String(t.doneBy || "").trim() || null,
    // WHEN THE PANEL PUT THE ROW IN READY, and therefore how long the reviewer has held it. Written by the settle on
    // the one transition into `ready`, cleared when the row moves back to running or queued, and kept on a done row as
    // the record of the wait. Absent on every file written before READY existed, which reads as "the clock is unknown"
    // rather than as a zero-length wait.
    readyAt: t.readyAt && Number.isFinite(Date.parse(String(t.readyAt))) ? new Date(String(t.readyAt)).toISOString() : null,
    // The legacy field follows the list: it names the CURRENT attempt (the last one), never the first one that ran.
    thread: threads.at(-1) || null,
    threads,
    // The tree each of those threads ran in ({ "<thread>": { path, project } }), written at the link. Absent on
    // every row written before the field existed - which reads as "nothing recorded", never as a guessed tree.
    threadTrees: normThreadTrees(t.threadTrees, threads),
    // ...AND WHICH RUN EACH OF THOSE THREADS WAS LINKED FOR ({ "<thread>": "<runId>" }, written at the link): what a
    // done row is read through once its newest link is a duplicate it never ran - see `threadOfRun`.
    threadRuns: normThreadRuns(t.threadRuns, threads),
    // EVERY ATTEMPT A CUT MADE ON THIS ROW (queue row 1201), newest LAST: `{thread, tree, branch, runId, at, via}`.
    // Written by `linkTaskRun` in the same write that links the thread and the run, so a keyed cut, a `ROW` cut, a
    // cut whose brief names one row and a SPAWN IN all leave the same record - and a KEYLESS cut, which used to leave
    // none, can no longer hide its live run from the card. Absent on every file written before the field existed;
    // `taskAttempts` reads those through `threads` and the `cut` receipt instead, so no file has to be migrated.
    runAttempts: normRunAttempts(t.runAttempts),
    // The RUN this row was last handed, written at the cut and at every resume (see the run section above). Absent on
    // every file written before the field existed, which reads as "no run id" - the guessing fallback, never a guess
    // passed off as evidence. A link with no id to give leaves whatever is here alone.
    runId: normRunId(t.runId),
    // THE CUT RECEIPT: what the SPAWN that carried this row actually did. `{tree, branch, runId, thread, at}` when a
    // worker started in a tree, `{refused, reason, at}` when none did - written in the same queue write that links
    // the run (lib/assistant.js `linkSpawnTask`), so a row is never left guessing what its cut produced. Absent on
    // every row no SPAWN has carried, and a row that names three of the four facts normalises to absent rather than
    // to a half receipt.
    cut: normCutReceipt(t.cut),
    worktree: String(t.worktree || "").trim() || null,
    // EVERY TREE THIS ROW PASSED THROUGH, newest last: `{path, branch, kind, reason, at}` (lib/row-trees.js). Written
    // at the cut (`linkTaskRun`) and at the landing (the settle's own close), while `worktree` above stays the CURRENT
    // tree - so a reader written before this field existed reads unchanged, and a row written before it reads with no
    // array at all rather than with a guessed one.
    trees: normTrees(t.trees),
    // The project the row is about, as a NAME. Absent on every file written before this field existed, which is why
    // the card DERIVES one from the worktree when it is missing and draws nothing when even that says nothing.
    project: normProject(t.project),
    // THE REPOSITORY THIS ROW LANDS IN, as `<owner>/<repo>` (queue row 1812), recorded by the CUT that made its tree -
    // the one moment the panel knows the project and its remote at once. It is what lets a bare PR number be resolved
    // and a receipt be found once the tree is gone (settled, reaped, or never cut): before it existed, a row could only
    // answer with `repoKeyOfTree(worktree)`, and a manager closing a row had to spell the remote from memory. Absent on
    // every row written before the field existed and on every row filed by hand, which reads as "no repository
    // recorded" - the ordinary tree read and its refusal, never a guessed name.
    repo: normaliseRepoName(t.repo),
    files: normQueueFiles(t.files),
    // A lane is a NAME two rows share by claiming the same file (see `laneInfo`): a stored one is taken as written,
    // and an absent one is derived from the files at read time, so a queue file written before lanes existed still
    // orders correctly.
    lane: normLane(t.lane),
    // WHAT TREE THIS ROW'S WORK NEEDS, when the row itself knows: one of lib/branch-kind.js's kinds, or null. It is the
    // ROW's own intent, and the SPAWN that carries this row out records it as the STATED kind of the tree it cuts
    // (lib/assistant.js `startSpawn` -> lib/features/spawn.js -> lib/jobs.js `rememberParent`). Null is the honest
    // answer for a row that says nothing - the cut then derives its kind and records that nothing was stated - so
    // nothing here ever fills it in.
    kind: normTaskKind(t.kind),
    // THE RUN'S OWN BUDGET this row asks for, in seconds (queue row 915): carried onto the job at the cut as its
    // `budget` field, which is the number `run_budget` is sent from and the number the reap judges the run's age
    // against. Absent on every row that names none, and that reads as "the panel's default" - never as zero. A stored
    // value that is not a positive number reads as absent here rather than throwing: this schema is also the reader of
    // a hand-edited file, so one bad line must not make a whole queue unreadable. The DOORS that set it (`addTask`,
    // `editTask`, the SPAWN grammar) refuse a bad number by name instead.
    budget: budgetSeconds(t.budget),
    // THE REVIEWED PR this row waits on, and the settle's last read of it. Both absent on every row that is not a
    // review row, which reads exactly as "no PR named" and keeps the ordinary PR rule.
    reviewPr: normReviewPr(t.reviewPr),
    reviewWait: normReviewWait(t.reviewWait),
    // THE PR THAT CARRIED THE WORK WHEN THE ROW'S OWN WAS CLOSED UNMERGED (queue row 1779). Absent on every row that
    // was not rebuilt, which reads exactly as "no second PR named" and keeps the ordinary close rule. A stored value
    // that is not a positive number reads as absent here (this schema also reads a hand-edited file); the edit door
    // refuses a bad one by name instead.
    supersededBy: normSupersededBy(t.supersededBy),
    // WHAT THE ROW'S WORK DELIVERS, when the row itself knows (queue row 1775): `"instance"` for work whose deliverable
    // is a live system - five workflow rows imported onto the DEV n8n instance, an object on a cluster, a table in a
    // database - which no pull request can prove, or `"repo"` for work that lands as a commit. Absent on every row
    // written before the field existed, and absent is judged as a repository row: the ordinary PR rule, unchanged.
    //
    // THE ROW'S OWN WORD, NEVER AN INFERENCE. `project` cannot carry it (row 1741 is project `n8n-workflow`, and the
    // DEV instance is exactly what its row delivers) and `kind` cannot either (it names the row's TREE, and a turnover
    // tree lands by pull request as it always did). A gate that guessed would either refuse a finished row forever or
    // let a repository row close on a shape that never proved a merge.
    deliverable: normDeliverable(t.deliverable),
    // THE READ-BACK, when the row's deliverable is an instance: the system, the objects touched with their version or
    // signature, the moment of measurement and the command that reproduces it. FOUR FACTS OR NONE - a partial one
    // normalises to absent here, because this schema also reads a hand-edited file, and the EDIT DOOR is what refuses a
    // partial one by name with the facts it is missing. It is recorded on the row rather than reported at close so a
    // later reader can RE-RUN the read instead of trusting the sentence that said it was done.
    instanceReadback: normInstanceReadback(t.instanceReadback),
    // THE PANEL'S TWO RECORDS about the run carrying this row (lib/run-budget-steer.js). `panelSteer` is the one
    // steer this run was given, keyed by the run id so the same run is never steered twice while a re-issued run on
    // the same row gets its own chance; `selfLanded` is the row's own record that its PR landed while the run was
    // still going. Both are written by the panel and by nothing else - no edit door takes them - and both are absent
    // on every row the panel has not judged.
    panelSteer: normPanelSteer(t.panelSteer),
    selfLanded: normSelfLanded(t.selfLanded),
    // WHAT THE ROW SAYS ABOUT ITS WAVE'S FILING (queue row 1198): asked, attached, denied or expired, with the
    // initiative and the permission record it waits on. Written by the cut and read (with the permission store) by the
    // queue read; absent on every row whose wave's filing was a fact, which is the ordinary case.
    initiativeAttach: normInitiativeAttach(t.initiativeAttach),
    // The loop steers this run was given, one per repeated input (row 1108): `{kind, at, runId, key, tool, count,
    // argument, by}`. Kept apart from `panelSteer` so the once-per-run record is not consumed by a steer that is owed
    // again for a different input, and read by the rule that must not repeat it on the next pass.
    loopSteers: normLoopSteers(t.loopSteers),
    // A recorded overlap exception (see `normLaneAllows` and lib/spawn-check.js `laneRefusal`): the file, the live
    // holder row the decision was made about, who allowed it, when and why. Absent on every row nobody allowed, and
    // an entry without a person's name is dropped - a waiver nobody signed is not a decision.
    laneAllow: normLaneAllows(t.laneAllow),
    // Where the reader dragged it. Absent on every file written before the pane had a drag; `orderOf` falls back to
    // the id for those, so an old queue keeps the order it always had.
    order: normOrder(t.order),
    attempts: Number.isFinite(Number(t.attempts)) ? Math.max(0, Number(t.attempts)) : 0,
    reason: clip(String(t.reason || ""), TASK_REASON_MAX),
    // The park's testable half. Absent (or `manual`) means the park is the reader's own and the panel never releases
    // it - that is a decision, not a missing value, so nothing here infers one from the reason. Release is only half
    // the reading: `manual` is not open work, while a park with NO hold counts as needing a person (see
    // lib/assistant/queue-ops.js `openQueueRows`), because nothing will ever release it and no decision says it may
    // sit unseen.
    hold: normHold(t.hold),
    movedFrom,
    // The task's PIPELINE assignment (lib/task-pipeline.js): `{pipeline, stage, enteredAt}`, or null for "the assistant
    // decides". Carried VERBATIM, because this file is not the pipeline's reader: a record naming a pipeline the bundle
    // no longer holds has to reach the window as `unresolved`, and normalising a broken one to null here would silently
    // put the task back on the default path — the one fallback the contract forbids.
    pipelineRun: t.pipelineRun ?? null,
    // The WAVE this task belongs to (lib/waves.js), carried the same way: an opaque id, kept as written (an unknown one
    // reaches the window as unresolved, never dropped), and absent on every file that predates waves. Membership is
    // explicit, so this field is the ONLY link between a task and a wave - no path, branch or lane is read as one.
    waveId: normWaveId(t.waveId),
    // THE INITIATIVE THAT WAVE NAMES (lib/wave-initiative.js). The write door stores it when the row's wave membership
    // is written, so a row filed under a wave carries its initiative without a second field the reader sets; a row
    // written before this field existed carries none and the READ derives it from `waveId` instead. Null here is
    // "nothing stored", never "no initiative" - the read is the one that decides, because only it has the wave store.
    initiativeId: normInitiativeId(t.initiativeId),
    // The abandonment a person recorded, with the reason it happened. A member the wave gate closes as abandoned
    // rather than done; absent on every row nobody abandoned, and an unnamed one normalises to none (see normAbandoned).
    abandoned: normAbandoned(t.abandoned),
    // The WAVE DRIVER's last decision for this row (see `normWaveAdvance`): written by the driver on the record it
    // read, never by a read. It is what makes a replayed settle start nothing twice, and the board draws nothing from
    // it - a decision is evidence, and the wave's own state is still derived on every read.
    waveAdvance: normWaveAdvance(t.waveAdvance),
  };
}

// The cap, applied identically on the way in and on the way out. Done work goes before live work: a queue's history
// is worth less than the task somebody is waiting on.
function capTasks(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  if (list.length <= TASK_CAP) return list;
  const drop = new Set();
  const excess = list.length - TASK_CAP;
  for (const t of list) {
    if (drop.size >= excess) break;
    if (t.state === "done") drop.add(t.id);
  }
  for (const t of list) {
    if (drop.size >= excess) break;
    drop.add(t.id);
  }
  return list.filter((t) => !drop.has(t.id));
}

// ---- the archive: the rows that CLOSED, kept beside the queue -------------------------------------------
//
// The cap is what makes the archive necessary: a queue over 200 rows drops its oldest DONE work first, so the record
// of what landed was the first thing a busy assistant lost. An entry is written on the SAME write that closes a row,
// and BEFORE the queue file itself, so a crash between the two leaves an entry for a row that still reads open
// (harmless - the retry finds it and skips it) and never leaves a closed row unrecorded. Entries are keyed by id and
// never rewritten: the first close is the record, and a row reopened and closed again keeps the entry it already has.
export const QUEUE_ARCHIVE_NAME = "queue-archive.json";
export const QUEUE_ARCHIVE_VERSION = 1;
/** The archive that sits beside one queue file. */
export const queueArchivePathOf = (file) => path.join(path.dirname(String(file || "")), QUEUE_ARCHIVE_NAME);

/** One archived row, normalised: the five facts a later wave, report or note can name it by. */
export function normArchiveEntry(raw) {
  const e = raw && typeof raw === "object" ? raw : null;
  if (!e) return null;
  const id = Number.isFinite(Number(e.id)) && Number(e.id) > 0 ? Number(e.id) : null;
  if (!id) return null;
  return {
    id,
    title: clip(String(e.title ?? "").trim(), TASK_TITLE_MAX),
    closedBy: String(e.closedBy || "").trim() || null,
    closedAt: typeof e.closedAt === "string" && e.closedAt ? e.closedAt : null,
    reason: clip(String(e.reason || ""), TASK_REASON_MAX),
  };
}

/**
 * Read the archive beside a queue file. A missing archive is not an error and writes nothing: a queue written before
 * this change has no archive until a write has something to record. The file is one small entry per closed row and is
 * read on a write, never on a snapshot read, so it needs no cache of its own.
 * @returns {{found: boolean, error: string|null, entries: object[], byId: Map<number, object>}}
 */
export function readQueueArchive(file) {
  const empty = { found: false, error: null, entries: [], byId: new Map() };
  if (!file) return empty;
  let raw;
  try {
    raw = JSON.parse(readFileSync(queueArchivePathOf(file), "utf8"));
  } catch (err) {
    if (err && err.code === "ENOENT") return empty;
    return { ...empty, error: reasonOf(err) };
  }
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : [];
  const seen = new Set();
  const entries = [];
  for (const record of list) {
    const entry = normArchiveEntry(record);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }
  return { found: true, error: null, entries, byId: new Map(entries.map((entry) => [entry.id, entry])) };
}

/** The archive entry for one id, or null. This is how a wave, a report or a note names work that left the queue. */
export function archivedTask(file, id) {
  const key = Number(id);
  if (!Number.isFinite(key) || key <= 0) return null;
  return readQueueArchive(file).byId.get(key) || null;
}

function writeQueueArchive(file, entries) {
  const archive = queueArchivePathOf(file);
  const tmp = `${archive}.${process.pid}.tmp`;
  const doc = { version: QUEUE_ARCHIVE_VERSION, entries };
  const body = `${JSON.stringify(doc, null, 1)}\n`;
  try {
    mkdirSync(path.dirname(archive), { recursive: true });
    writeFileSync(tmp, body, "utf8");
    // Windows refuses a rename onto a target another process holds open (a scanner, an editor) with EPERM or EBUSY
    // rather than waiting, and this file is rewritten on EVERY close. Retry, and write the record directly as the last
    // resort: the archive reaching the disk matters more than the swap being atomic (the rule lib/held-replies.js uses).
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, archive);
        return;
      } catch (err) {
        if (attempt >= 4) {
          writeFileSync(archive, body, "utf8");
          return;
        }
      }
    }
  } catch (err) {
    const e = new Error(`could not write ${archive}: ${reasonOf(err)}`);
    e.code = "queue-archive-write-failed";
    throw e;
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* it was renamed, or it was never created */
    }
  }
}

// The tasks in a queue FILE as written, before the cap. The write path archives what the cap is about to drop, and the
// rows furthest over the cap are exactly the ones a capped read cannot see - so this is a second parse, not a reuse.
function readQueueTasksRaw(file) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];
    const seen = new Set();
    const out = [];
    for (const record of list) {
      const task = pickTask(record);
      if (!task || seen.has(task.id)) continue;
      seen.add(task.id);
      out.push(task);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Read one queue file into a snapshot. A missing file is a first boot, not an error. The nextId is DERIVED on load
 * rather than trusted: a hand-edited file must never be able to hand the same id out twice, which is the one property
 * the whole scheme rests on.
 *
 * KEPT UNTIL THE FILE CHANGES. A snapshot builds every assistant's queue, and it is rebuilt far more often than a
 * queue is written - measured 2026-11-24, the synchronous part of a snapshot build was dominated by these reads
 * (readQueueFile's own time plus the native read/openFileHandle frames it triggers): four queues of 0.4-0.5 MB each,
 * re-read, re-parsed and re-normalised on every build. A stat is ~40x cheaper than the read, so the parsed result is
 * kept against the file's mtime and size and dropped by writeQueueFile, which is the only writer this module owns.
 * A caller must treat the returned tasks as read-only: they are shared with the cache.
 * @returns {{found: boolean, error: string|null, tasks: object[], nextId: number}}
 */
const readCache = new Map(); // file -> { mtimeMs, size, result }
const READ_CACHE_CAP = 256;

export function readQueueFile(file) {
  if (!file) return { found: false, error: null, tasks: [], nextId: 1, stamp: "" };
  let stamp;
  try {
    const st = statSync(file);
    stamp = { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    readCache.delete(file);
    return { found: false, error: null, tasks: [], nextId: 1, stamp: "" };
  }
  const hit = readCache.get(file);
  if (hit && hit.mtimeMs === stamp.mtimeMs && hit.size === stamp.size) return hit.result;
  let result;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];
    const seen = new Set();
    const tasks = [];
    for (const r of list) {
      const t = pickTask(r);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      tasks.push(t);
    }
    const capped = capTasks(tasks);
    const nextId = Math.max(
      Number(raw?.nextId) || 1,
      capped.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1,
    );
    result = { found: true, error: null, tasks: capped, nextId };
  } catch (err) {
    // A broken file is cached too: re-parsing it on every build would cost the same as a good one and answer the same.
    result = { found: false, error: reasonOf(err), tasks: [], nextId: 1 };
  }
  // The stamp the page compares against its cached view: mtime+size as one string. It is written ONCE, on the parse that
  // this entry caches, so a cache hit answers with the stamp it was built from - and it moves on ANY writer's write,
  // which is the whole point of putting it in the payload (an assistant frame, /api/state) rather than a clock in the tab.
  result.stamp = `${stamp.mtimeMs}:${stamp.size}`;
  if (readCache.size >= READ_CACHE_CAP) readCache.delete(readCache.keys().next().value);
  readCache.set(file, { ...stamp, result });
  return result;
}

/**
 * Write one queue file. Atomic — tmp + rename — like every other store in this panel: a crash mid-write leaves the
 * previous queue intact rather than a half-written one. The cap is applied here as well as on read.
 * @returns {object[]} the tasks actually written
 */
export function writeQueueFile(file, tasks = [], nextId = null) {
  const incoming = (Array.isArray(tasks) ? tasks : []).map(pickTask).filter(Boolean);
  const list = capTasks(incoming);
  // The archive first, then the queue write: a closed row that leaves this write (closed now, dropped by the cap, or
  // deleted since the last write) is recorded before the bytes that drop it land. `prev` is read UNCAPPED, because the
  // rows a capped read hides are exactly the closed ones an over-cap file is about to lose.
  const closed = new Map();
  for (const task of incoming) if (task.state === "done" && !closed.has(task.id)) closed.set(task.id, task);
  for (const task of readQueueTasksRaw(file)) if (task.state === "done" && !closed.has(task.id)) closed.set(task.id, task);
  const archive = readQueueArchive(file);
  if (archive.error) {
    const e = new Error(`could not read ${queueArchivePathOf(file)} (${archive.error}) - refusing to overwrite the record of closed rows`);
    e.code = "queue-archive-unreadable";
    throw e;
  }
  const fresh = [];
  for (const [id, task] of closed) {
    if (archive.byId.has(id)) continue;
    fresh.push({ id, title: task.title, closedBy: task.doneBy || null, closedAt: task.doneAt || null, reason: task.reason || "" });
  }
  const entries = fresh.length ? [...archive.entries, ...fresh] : archive.entries;
  if (fresh.length) writeQueueArchive(file, entries);
  const doc = {
    version: QUEUE_VERSION,
    // The floor includes the ARCHIVE: handing an id back out after its row left the queue would make the entry a lie,
    // and a wave, report or note naming it would point at a different piece of work.
    nextId: Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1, entries.reduce((n, e) => Math.max(n, e.id), 0) + 1),
    tasks: list,
  };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(doc, null, 1)}\n`, "utf8");
    renameSync(tmp, file);
    readCache.delete(file); // this module's own write is the one change the stat could miss within its timestamp resolution
  } catch (err) {
    const e = new Error(`could not write ${file}: ${reasonOf(err)}`);
    e.code = "queue-write-failed";
    throw e;
  }
  return list;
}

/** Read one assistant's queue straight from its state directory. */
export function readQueueFor(stateDir, id) {
  return readQueueFile(queuePathOf(stateDir, id));
}

/** Write one assistant's queue straight to its state directory. */
export function writeQueueFor(stateDir, id, tasks, nextId = null) {
  return writeQueueFile(queuePathOf(stateDir, id), tasks, nextId);
}

// ---- the operations a caller may ask for --------------------------------------------------------------

/**
 * THE WAVE A FILING NAMES, under either name the panel's doors spell (queue row 1766).
 *
 * `wave` is the edit door's field (`editTask` writes it to the row's `waveId`) and the one the digest's one-press
 * attach payload prints; `waveId` is the name the row stores and the one this module has always read. A caller that
 * files a row obeys whichever note taught it the shape, so the create path reads both and resolves them to the ONE id
 * the row keeps. Two different ids in one payload is a caller that has not decided which wave the row is for, which is
 * refused by name instead of answered with one of them.
 * @returns {string|null} the id the row joins, or null for a row filed with no wave
 */
export function filedWaveId(input = {}) {
  const direct = normWaveId(input.waveId);
  const aliased = normWaveId(input.wave);
  if (direct && aliased && direct !== aliased) {
    const e = new Error(
      `the add names two different waves - waveId "${direct}" and wave "${aliased}" - and a row joins one: send the id under a single name, or attach it afterwards with the queue's edit door`,
    );
    e.code = "queue-wave";
    throw e;
  }
  return direct || aliased || null;
}

/**
 * Add one task. The title is the only required field; everything else defaults to "nothing known yet" - `project` and
 * `files` included, so a caller that knows only the work is still a valid caller. The task starts `queued` and a
 * payload that names any OTHER state is refused by name rather than overwritten: work that is already running is set
 * to running by `setTaskState`, through the same door as everything else, so the startedAt stamp is never a caller's
 * guess and a word the store does not know can never be filed (queue row 1781).
 *
 * `carriedKey` is the turn line this row stands for (`<turn id>|queue|<index>`), and a row that already carries it is
 * returned instead of a second one being pushed: a turn re-read after the panel's 50-id harvest mark aged out must
 * not file its line again. The key comes from the CALLER's argument and never from `input`, because the page posts
 * `input` and must not be able to claim a line this panel never carried.
 *
 * `notice` is the same kind of argument, for the one row that is not work: the collision flow's filing sets it (see
 * `isNotice` above) and no payload can. It is written on the row and read by the counters, so a closed notice is
 * counted apart from landed work.
 * @returns {{task: object, tasks: object[], nextId: number, duplicate?: boolean}}
 */
export function addTask(tasks, input = {}, { by = "reader", at = new Date(), nextId = null, carriedKey = null, notice = false } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const title = clip(String(input.title ?? "").trim(), TASK_TITLE_MAX);
  if (!title) {
    const e = new Error("a task needs a title");
    e.code = "queue-title";
    throw e;
  }
  const base = Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1);
  // A FILED ROW IS QUEUED, AND A PAYLOAD THAT NAMES ANOTHER STATE IS REFUSED BY NAME (queue row 1781). The payload's
  // word used to be overwritten in silence by the `state: "queued"` below, which is the defect the EDIT door ended in
  // row 1201: a caller that posted a field believed it had written it. `queued` is honoured - it is what the row
  // becomes - and anything else is refused with the door that does write a state, so a word the store does not know
  // can never enter the file through this door and never has to be rewritten on the way back out.
  const filedState = String(input.state ?? "").trim();
  if (filedState && filedState !== "queued") {
    const why = isTaskState(filedState)
      ? `a new row is filed queued, not ${filedState}: file it and move it with the \`state\` action, which stamps the clock and the reason the move owns - nothing was written`
      : `${JSON.stringify(filedState)} is not one of the queue's states (${TASK_STATES.join(", ")}), and a new row is filed queued - nothing was written`;
    throw Object.assign(new Error(why), { code: "queue-state" });
  }
  const key = normCarriedKey(carriedKey);
  if (key) {
    const already = list.find((t) => t && normCarriedKey(t.carriedKey) === key);
    if (already) return { task: already, tasks: list, nextId: base, duplicate: true };
  }
  // A BUDGET A ROW FILED WITH IS REFUSED BY NAME when it is not a positive number of seconds (queue row 915). The
  // schema would read a bad one as absent, and a row that silently dropped the number it was filed with is the exact
  // failure the field exists to end: the worker would die at 1800 s and nobody would know why.
  if (input.budget !== undefined && input.budget !== null && input.budget !== "") {
    const why = budgetRefusal(input.budget);
    if (why) throw Object.assign(new Error(why), { code: "queue-budget" });
  }
  // A ROW FILED WITH A WAVE NAMES IT UNDER EITHER NAME THE DOORS SPELL (queue row 1766). `wave` is the field the EDIT
  // door takes and the one the digest's one-press attach payload prints; `waveId` is the field the row stores. The
  // create path read only `waveId`, so an add that carried `wave` - the name every assistant-facing note teaches - was
  // answered ok: with `waveId: null` and no error at all, and the row sat outside the wave its caller had named. Both
  // names are read here, and two DIFFERENT ids in one payload are refused rather than silently picking one.
  const waveId = filedWaveId(input);
  const task = pickTask({
    ...input,
    id: base,
    title,
    // After `...input` on purpose: this is the one normalised id both names resolve to, so `wave` alone cannot be
    // dropped by a schema that has no such field, and `wave: null` cannot clear an id the payload also wrote.
    waveId,
    // Overwrites whatever `input` carried: the key is the caller's to give (see above), never the payload's.
    carriedKey: key,
    // THE SAME RULE FOR THE NOTICE FLAG (queue row 1387). The collision flow files a notice and says so; a payload that
    // posted `notice: true` on its own would hide its row from the done count, so the field is the CALLER's and
    // `...input` is overwritten here. False is what a page's add gets, and it reads as absent on the row.
    notice: notice === true,
    state: "queued",
    createdBy: by,
    createdAt: nowIso(at),
    startedAt: null,
    doneAt: null,
    doneBy: null,
    // A new row is on no run yet, and the id is evidence rather than a field a caller may claim: the cut and the
    // resume write it (`linkTaskRun`), never a payload from the page.
    runId: null,
    attempts: 0,
    reason: "",
    // A new row is on nobody's abandonment list: an abandonment is a person's later decision, recorded through the
    // edit door with the sentence that decided it, never a field a create payload claims.
    abandoned: null,
  });
  list.push(task);
  return { task, tasks: capTasks(list), nextId: base + 1 };
}

/**
 * THE FIELDS THE EDIT DOOR CARRIES (queue row 1201), and the refusal for every other name.
 *
 * `edit` answered 200 and wrote nothing for a field it did not carry - `threads` and `threadTrees` were measured -
 * so a caller that posted one believed it had written it. The door now refuses BY NAME instead: every key it does
 * not carry is listed with the door that does carry it, and nothing is written. The envelope a POST arrives in
 * (`action`, `assistantId`, `id`, `by`) is not a field and is stripped by `editPatch` before this is asked.
 */
export const EDIT_FIELDS = Object.freeze([
  "title",
  "detail",
  "reason",
  "abandoned",
  "wave",
  "files",
  "project",
  "repo",
  "runId",
  "cut",
  "lane",
  "laneAllow",
  "kind",
  "budget",
  "reviewPr",
  "supersededBy",
  "deliverable",
  "instanceReadback",
  "order",
  "hold",
  "thread",
  "worktree",
]);

// Where a field this door does not carry IS written, so the refusal names the fix instead of only the obstacle.
const EDIT_ELSEWHERE = Object.freeze({
  state: "the `state` action",
  owner: "the `reassign` action",
  notice: "the collision flow that files it (`lib/collision-flow.js` `queueRowsFor`) - whether a row is a notice is what it WAS when it was filed, not an edit",
  threads: "the cut or the resume (`linkTaskRun`) - a thread is a fact about a run that started, and an edit cannot invent one",
  threadTrees: "the cut that ran there (`linkTaskRun`) - the tree of an agent nobody started is not a fact",
  threadRuns: "the cut that ran there (`linkTaskRun`)",
  runAttempts: "the cut that started the run (`linkTaskRun`)",
  attempts: "the panel's own settle, and the cut that starts the run",
});

/** The POST envelope, taken off a payload so only the fields the door owns are read as an edit. */
export function editPatch(payload = {}) {
  const body = payload && typeof payload === "object" ? payload : {};
  const patch = { ...body };
  for (const key of ["action", "assistantId", "by", "id", "append"]) delete patch[key];
  return patch;
}

/**
 * The refusal for an edit that names a field this door does not carry, or null when every key is one it owns.
 * @returns {{code:string, reason:string, remedy:string}|null}
 */
export function editRefusal(patch = {}) {
  const known = new Set(EDIT_FIELDS);
  const keys = Object.keys(patch && typeof patch === "object" ? patch : {});
  const unknown = keys.filter((key) => !known.has(key));
  if (!unknown.length) return null;
  const named = unknown.map((key) => `\`${key}\``).join(", ");
  const elsewhere = unknown.map((key) => EDIT_ELSEWHERE[key]).filter(Boolean);
  const dropped = unknown.filter((key) => !EDIT_ELSEWHERE[key]).map((key) => `\`${key}\``);
  const reason =
    `the edit names ${named}, which ${unknown.length === 1 ? "is not a field" : "are not fields"} this door carries - ` +
    `it writes ${EDIT_FIELDS.join(", ")}, and nothing was written for the rest. A field it does not carry is refused by ` +
    `name rather than answered ok`;
  const remedy = [elsewhere.length ? `${elsewhere.join("; ")}` : "", dropped.length ? `drop ${dropped.join(", ")}` : ""]
    .filter(Boolean)
    .join("; and ");
  return { code: "queue-field", reason, remedy: remedy || "drop the field, or use the door that writes it" };
}

/**
 * Change the words or the claims of one task. Owner and state are NOT here: they are the two facts with a history
 * (`reassignTask` records movedFrom, `setTaskState` stamps startedAt/doneAt), and a patch that could set them would be
 * a second door with none of the bookkeeping.
 * @returns {{task: object, tasks: object[]}|null} null when no task has that id
 */
export function editTask(tasks, id, patch = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  // A FIELD THIS DOOR DOES NOT CARRY IS REFUSED BY NAME (queue row 1201). Silently ignoring it answered 200 over a
  // write that never happened, which is how `threads` and `threadTrees` edits were believed.
  const refused = editRefusal(patch);
  if (refused) throw Object.assign(new Error(refused.reason), { code: refused.code, remedy: refused.remedy });
  const t = list[i];
  const next = { ...t };
  if (patch.title !== undefined) {
    const title = clip(String(patch.title ?? "").trim(), TASK_TITLE_MAX);
    if (!title) {
      const e = new Error("a task needs a title");
      e.code = "queue-title";
      throw e;
    }
    next.title = title;
  }
  if (patch.detail !== undefined) next.detail = clip(String(patch.detail ?? ""), TASK_DETAIL_MAX);
  // `reason` is the sentence a row is read by - why it is parked, why it finished - and it belongs here with the other
  // prose. `setTaskState` writes it on a move, but a row that is NOT moving (a park whose condition is still true, a
  // done row whose closure sentence is wrong) had no door to correct it: `state` with the same state returns early and
  // `edit` did not carry the field. Set or CLEARED by `""`; absent leaves the row alone, like every field here.
  if (patch.reason !== undefined) next.reason = clip(String(patch.reason ?? ""), TASK_REASON_MAX);
  // A member abandoned for a named reason (lib/waves.js): set with `{reason, at, by}` or a bare string, cleared with
  // `null` or `""`. An unnamed value normalises to null, so the gate answers cannot tell rather than closing on a
  // status word. `undefined` leaves the row alone, like every field here.
  if (patch.abandoned !== undefined) next.abandoned = normAbandoned(patch.abandoned);
  // The WAVE this card belongs to (lib/waves.js). Membership is the task's own `waveId`, so this edit is the ONE door a
  // card joins a wave through: a wave record holds no member list, and a route that wrote one would be a second map of
  // a fact the queue already keeps. Normalised by the SAME `normWaveId` the schema uses, in the same three shapes every
  // field here takes: absent leaves the row where it is (an ordinary title edit cannot pull a card out of its wave),
  // and `null` or `""` clears it, which is also how a card LEAVES the wave it came from - there is no separate move and
  // no default wave. This function is PURE and writes whatever id it is given; the DOOR above it (`queueMutate`, the
  // add and edit actions) is what refuses an id the panel's wave store does not hold, by name and before any write,
  // so a row can neither be filed nor moved into a wave nobody can show (queue row 1766). A pure caller - a settle, a
  // migration, a hand-edited file - still reads an id it cannot resolve as the id itself, never as a guessed wave.
  if (patch.wave !== undefined) next.waveId = normWaveId(patch.wave);
  if (patch.files !== undefined) next.files = normQueueFiles(patch.files);
  // Set or CLEARED: an edit that names no project is how a row whose project was a guess goes back to "nothing known",
  // which is the same state a file written before the field reads. Absent from the patch leaves the row alone, so an
  // ordinary title edit cannot erase the project the cut wrote.
  if (patch.project !== undefined) next.project = normProject(patch.project);
  // `runId` is the RUN the row is on, and an edit is the door a row FILED after the fact takes to name it: a SPAWN's
  // cut writes the id through `linkTaskRun`, but a row filed by a reader, a script or a stage carries no run at all,
  // so without this branch the only way to attach one was to re-cut the task - and until then the row could only be
  // read through the tree/thread guess, never through the run it actually names. Normalised by the SAME `normRunId`
  // the schema uses, so a script's value is clipped exactly like one from the store. Set or CLEARED, like `project`:
  // `null` or `""` returns the row to the guessing fallback a file written before the field reads as, and `undefined`
  // leaves it alone so a title edit cannot erase the run the cut wrote. The state is NOT touched here - starting a
  // row stays `setTaskState`'s decision, and this field only says WHICH run a running row is.
  if (patch.runId !== undefined) next.runId = normRunId(patch.runId);
  // THE CUT RECEIPT, through the edit door for the callers that write one AFTER the cut (a refusal the cut could not
  // link, a repair): set with an object, cleared with `null` or `""`, absent leaves the row's record alone. Normalised
  // by the same `normCutReceipt` the writer and the schema use, so a hand-written one cannot claim three of the four
  // facts and read as a completed cut.
  if (patch.cut !== undefined) next.cut = patch.cut === null || patch.cut === "" ? null : normCutReceipt(patch.cut);
  if (patch.lane !== undefined) next.lane = normLane(patch.lane);
  // The row's own statement of what tree its work needs. Set or CLEARED (`null`/`""` returns it to "the row says
  // nothing", which the cut reads as `statedKind: null`); absent leaves it alone, like every field here.
  if (patch.kind !== undefined) next.kind = normTaskKind(patch.kind);
  // THE ROW'S RUN BUDGET, in seconds (queue row 915), through the SAME edit door as the rest of the row. Set with a
  // positive whole number (or a numeric string, since this door is HTTP and a script may send "3600"), cleared with
  // `null` or `""` so the panel's default applies again, and absent leaves it alone so a title edit cannot erase it.
  // A number that is not positive is REFUSED BY NAME here, with the value quoted: the schema cannot say so, because a
  // read must survive a hand-edited file, but a door that was asked has to answer.
  if (patch.budget !== undefined) {
    if (patch.budget === null || patch.budget === "") {
      next.budget = null;
    } else {
      const why = budgetRefusal(patch.budget);
      if (why) throw Object.assign(new Error(why), { code: "queue-budget" });
      next.budget = budgetSeconds(patch.budget);
    }
  }
  // The PR a review row waits on. Set with `<owner>/<repo>#<n>`, cleared with `null` or `""` (the row goes back to
  // the ordinary PR rule); absent leaves it alone, like every field here. `reviewWait` is NOT editable: it is the
  // settle's own record of what it last read, and a hand-written one would make the next read skip a wake.
  //
  // A VALUE THE DOOR CANNOT READ IS REFUSED, NOT DROPPED (queue row 1749). This branch used to normalize through a
  // reader that accepted only the ref, so `reviewPr: 1835` wrote `null` and answered ok - the write the gate's own
  // refusal asks an author for was the write that silently did nothing. The door (`queue-ops.js` `edit`, through
  // `resolveReviewPr`) resolves a bare number and a PR URL before this pure write; anything still unreadable here is a
  // caller that bypassed it, and it is refused with the value quoted rather than half-kept.
  if (patch.reviewPr !== undefined) {
    const resolved = resolveReviewPr(patch.reviewPr);
    if (!resolved.ok) throw Object.assign(new Error(resolved.error), { code: "queue-review-pr" });
    next.reviewPr = resolved.ref;
  }
  // THE PR THAT SUPERSEDED THE ROW'S OWN (queue row 1779), stated as `<owner>/<repo>#<n>` - the evidence a later done
  // reads, with its own repository, so a row whose tree is gone can still be judged (queue row 1812). Cleared with
  // `null` or `""`, absent leaves it alone, and a bare number (or the PR's URL) is resolved by the door to the ref when
  // the row records a repository. A value that names no pull request is REFUSED BY NAME with the value quoted, because
  // a silently dropped number is exactly the wedge this field exists to end: the row would still name the closed PR
  // and still be unclosable, with no sign that the caller's write went nowhere.
  if (patch.supersededBy !== undefined) {
    if (patch.supersededBy === null || patch.supersededBy === "") {
      next.supersededBy = null;
    } else {
      const resolved = resolveSupersededBy(patch.supersededBy);
      if (!resolved.ok) throw Object.assign(new Error(resolved.error), { code: "queue-superseded" });
      next.supersededBy = resolved.ref;
    }
  }
  // THE REPOSITORY THIS ROW LANDS IN, as `<owner>/<repo>` (queue row 1812). Written by the CUT; writable here so a row
  // filed before the field existed - or one whose tree has been reaped - can still record what the panel knew. Set with
  // a name, cleared with `null`/`""`, absent leaves it alone; a path or a sentence is REFUSED BY NAME rather than read
  // as no name, because a row that silently forgets its repository cannot resolve a bare number later.
  if (patch.repo !== undefined) {
    if (patch.repo === null || patch.repo === "") {
      next.repo = null;
    } else {
      const name = normaliseRepoName(patch.repo);
      if (!name) {
        throw Object.assign(
          new Error(`a repo is <owner>/<repo>, and ${JSON.stringify(patch.repo)} is not one - the edit wrote nothing`),
          { code: "queue-repo" },
        );
      }
      next.repo = name;
    }
  }
  // WHAT THE ROW'S WORK DELIVERS (queue row 1775). Set with `"instance"` (work whose deliverable is a live system) or
  // `"repo"`, cleared with `null`/`""` so the row goes back to the default rule, which is the repository one; absent
  // leaves it alone, like every field here. A word that is neither is REFUSED BY NAME with the value quoted: an edit
  // that silently cleared the declaration would leave a finished instance row judged as a repository row with no PR -
  // the exact wedge the field exists to end, written by the door that was supposed to end it.
  if (patch.deliverable !== undefined) {
    if (patch.deliverable === null || patch.deliverable === "") {
      next.deliverable = null;
    } else {
      const kind = normDeliverable(patch.deliverable);
      if (!kind) {
        throw Object.assign(
          new Error(`a deliverable is "instance" (the work landed in a live system) or "repo" (the work landed as a commit), and ${JSON.stringify(patch.deliverable)} is neither - the edit wrote nothing`),
          { code: "queue-deliverable" },
        );
      }
      next.deliverable = kind;
    }
  }
  // THE INSTANCE READ-BACK, written through the same door the gate reads it from (queue row 1775). Set with the four
  // facts (`system`, `objects`, `at`, `command`), cleared with `null`/`""`; absent leaves it alone. A partial one is
  // refused BY NAME, with the facts it is missing, rather than stored as nothing - a caller that believes it recorded
  // a proof is the failure this field exists to end, and the door is the only place that can say which fact is absent
  // while the author is still there to supply it.
  //
  // IT IS WRITABLE WITHOUT THE DECLARATION ON PURPOSE: a repository row carrying a read-back is a row the DONE GATE has
  // to be able to SEE and refuse (the fourth fixture of queue row 1775), and a door that refused to store it would hide
  // the very mistake the gate is there to name.
  if (patch.instanceReadback !== undefined) {
    if (patch.instanceReadback === null || patch.instanceReadback === "") {
      next.instanceReadback = null;
    } else {
      const readback = normInstanceReadback(patch.instanceReadback);
      if (!readback) {
        const missing = readbackMissing(patch.instanceReadback);
        throw Object.assign(
          new Error(
            `an instance read-back needs four facts, and this one is missing ${missing.length ? missing.join(", and ") : "all of them (it is not an object with system, objects, at and command)"} - the edit wrote nothing`,
          ),
          { code: "queue-readback" },
        );
      }
      next.instanceReadback = readback;
    }
  }
  // A recorded overlap exception (lib/spawn-check.js `laneRefusal`). Set with a list, cleared with `[]` or `null`;
  // absent leaves it alone, like every field here. The queue's own `allow-overlap` action is the door that writes it,
  // and this branch is what makes that write land in the file through the same schema every read uses.
  if (patch.laneAllow !== undefined) next.laneAllow = patch.laneAllow === null ? [] : normLaneAllows(patch.laneAllow);
  // `order` is here so a hand-written or scripted edit can place a row without sending a whole list; the pane itself
  // goes through `reorderTasks`, which is the one door that checks the list as a whole.
  if (patch.order !== undefined) next.order = normOrder(patch.order);
  if (patch.hold !== undefined) {
    // The hold travels on the row's own fields because the only other door into a task (`setTaskState`) is handed
    // `state` and `reason` and nothing else by the route and by the Assistant's `queueMutate`. So a caller that wants a
    // typed park writes the hold here and then asks for `parked`; `setTaskState` CLAIMS it: it refuses one that is
    // already false at that moment and stamps its `since`. Setting it on a row that is not parked is inert by design —
    // nothing reads a hold on a queued or running row, and the park is what makes it mean something.
    if (patch.hold === null || patch.hold === "") {
      next.hold = null;
    } else {
      const hold = normHold(patch.hold);
      if (!hold) {
        const e = new Error(`a hold needs a kind (${TASK_HOLD_KINDS.join(", ")}) and a value — got ${JSON.stringify(patch.hold)}`);
        e.code = "queue-hold";
        throw e;
      }
      next.hold = hold;
    }
  }
  if (patch.thread !== undefined) {
    // A new thread is APPENDED to the task's agents, never a replacement: the pane draws one sub-row per agent, and the
    // run that had it first is the record of how the work got here. The legacy `thread` follows the append, because it
    // names the attempt the row is on NOW: an older reader that knows only that field is handed the live attempt's
    // thread rather than the first one that died (queue row 1189). An empty value is ignored — a thread is a fact
    // about a run that happened, and an edit cannot un-happen it.
    next.threads = normThreads(t.thread, [...(t.threads || []), patch.thread]);
    // WHICH RUN THIS LINK WAS MADE FOR, when the same edit names one (the door a row filed after the fact takes to
    // name its run): recorded with the thread so a later read can tell the attempt from a later duplicate (row 1193).
    const linkedRun = normRunId(patch.runId);
    if (linkedRun) next.threadRuns = { ...(taskThreadRuns(t) || {}), [clip(String(patch.thread ?? "").trim(), TASK_THREAD_MAX)]: linkedRun };
    // The legacy field names the attempt the row is on NOW: the newest link on a row that is still going, and the one
    // that FINISHED on a done row - a duplicate linked after the finish belongs in the history and nowhere else.
    next.thread = (String(t.state || "") === "done" ? threadOfRun(next) || t.thread : null) || next.threads.at(-1) || null;
  }
  if (patch.worktree !== undefined) next.worktree = String(patch.worktree || "").trim() || null;
  list[i] = next;
  return { task: next, tasks: list };
}

/**
 * Move one task to another state, stamping the timestamps the state owns. A transition to the state it is already in
 * changes nothing and is reported as such: a press that did nothing must not look like a press that did.
 *
 * A PARK is the one transition that carries a claim about the world, so it is the one that can be refused before it is
 * written. The hold comes from `hold` when the caller has one, and otherwise from the row itself (a hold set through
 * `editTask`, which is the only door a route has). A hold that is already false — the target row is done, the thread
 * has no live run and its run has ended, the job is over, the path is gone — is refused with the sentence naming the
 * part that is false: parking on it would write a row that can only release on the next sweep, which is the same as
 * not parking at all. A `manual` park (and no hold) is always allowed and never released by the panel.
 *
 * Re-parking a row that is already parked is allowed when the hold changes (that is how one of the six prose parks on
 * disk becomes a typed one), and when the HOLD IS THE SAME but the reason or the detail differs: a park is a condition
 * (the hold) plus evidence (the reason and the detail), and the evidence is the caller's to correct. That second half
 * was missing: the early return dropped the new reason and detail on the floor and answered "already parked", so the
 * sentence a parked row is judged by could never be rewritten (row 79). A prose-only re-park keeps the hold's original
 * `since` - the park did not move - and a park that names a different hold stamps the new one.
 * @returns {{task: object, tasks: object[], changed: boolean}}
 */
export function setTaskState(tasks, id, next, { by = "reader", reason = "", detail = undefined, at = new Date(), hold, isLive, jobs, permissionStatus } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const want = String(next || "").trim();
  // A STATE WORD THE STORE DOES NOT KNOW IS REFUSED HERE, BY NAME, AND NOTHING IS WRITTEN (queue row 1781). This is the
  // write half of the read rule above: a word outside the six can never be stored through a door, so the read never has
  // to rewrite one. The row keeps whatever word it already holds - an unknown word on disk is preserved by `pickTask`,
  // never converted into one of these and never into a state this door would then accept.
  if (!TASK_STATES.includes(want)) {
    const e = new Error(`unknown task state: ${want || "(none)"} - use ${TASK_STATES.join(", ")}`);
    e.code = "queue-state";
    throw e;
  }
  // READY IS THE PANEL'S WORD. It claims three facts a reader's press did not read - the branch is pushed, the pull
  // request is open, and the host says it can merge - so the one transition a person cannot write is this one. The
  // settle writes it directly; a reader who wants it back in play moves the row to queued or parked.
  if (want === "ready" && !TASK_READER_STATES.includes(want)) {
    const e = new Error(
      `#${id} cannot be moved to ready by hand: ready is the panel's own verdict (the branch is pushed and its pull request is open and mergeable) - move it to queued, running, parked or done`,
    );
    e.code = "queue-state";
    throw e;
  }
  const t = list[i];
  // AN ABANDONMENT OWES A REASON, AND THE DOOR REFUSES BY NAME WITHOUT ONE (queue row 1779). `abandoned` is the word
  // for work a person dropped: it is CLOSED, and unlike `done` there is no landing behind it to point at, so the
  // sentence that decided it is the only record the row will have. A reason already recorded on the row counts when
  // the caller sends none - re-writing the same abandonment is not a new decision - but a bare `abandoned` on a row
  // whose own record says nothing is refused rather than stored as a status word.
  const abandonWhy = clip(String(reason || "").trim() || String((t.abandoned && t.abandoned.reason) || "").trim(), TASK_REASON_MAX);
  if (want === "abandoned" && !abandonWhy) {
    const e = new Error(
      `#${t.id} cannot be moved to abandoned without a reason: an abandonment is a person's decision that the work will not land, and the sentence deciding it is the only record the row has - send the reason and the row is dropped, send none and nothing is written`,
    );
    e.code = "queue-state";
    throw e;
  }
  // An explicit hold wins; otherwise the row's own is what the park is claiming. `undefined` and `null` both mean
  // "whatever the row already carries", which is what makes the two-step park work without a second call site.
  const explicit = hold === undefined ? t.hold : hold;
  const claimed = normHold(explicit);
  if (explicit != null && explicit !== "" && !claimed) {
    const e = new Error(`#${t.id} cannot be parked on that hold: it needs a kind (${TASK_HOLD_KINDS.join(", ")}) and a value`);
    e.code = "queue-hold";
    throw e;
  }
  const judged =
    want === "parked" && claimed && claimed.kind !== "manual"
      ? holdState(claimed, { isLive: typeof isLive === "function" ? isLive : () => false, jobs: jobs ?? null, tasks: list, task: t, permissionStatus })
      : null;
  if (t.state === want) {
    // Already there. For every state but `parked` this is a no-op; for a park, a DIFFERENT hold is a re-park and is
    // applied (and validated) like any other, because "parked on the wrong thing" is the defect this replaces. A park
    // whose hold is UNCHANGED but whose prose differs is a correction of the evidence, and is applied too: the reason
    // and the detail are what a reader acts on, and dropping them because the condition did not move is what made a
    // parked row's prose unrewritable (row 79). An ABANDONED row is the same case as the park's prose: the sentence is
    // corrected by writing it again, and the same sentence a second time is a no-op.
    if (want === "abandoned") {
      if (abandonWhy === clip(String((t.abandoned && t.abandoned.reason) || t.reason || ""), TASK_REASON_MAX)) {
        return { task: t, tasks: list, changed: false };
      }
    } else if (want !== "parked") {
      return { task: t, tasks: list, changed: false };
    } else {
      const same = (claimed?.kind || null) === (t.hold?.kind || null) && (claimed?.value || "") === (t.hold?.value || "");
      const prose = reason === "" || clip(String(reason || ""), TASK_REASON_MAX) === clip(String(t.reason || ""), TASK_REASON_MAX);
      const noted = detail === undefined || clip(String(detail ?? ""), TASK_DETAIL_MAX) === clip(String(t.detail ?? ""), TASK_DETAIL_MAX);
      if (same && prose && noted) return { task: t, tasks: list, changed: false };
    }
  }
  if (want === "parked" && judged && judged.held === false) {
    const e = new Error(
      `cannot park #${t.id} on ${claimed.kind} ${claimed.value}: ${judged.why} — that hold is already false, so the row could only release on the next sweep`,
    );
    e.code = "queue-hold";
    throw e;
  }
  const atIso = nowIso(at);
  const updated = { ...t, state: want };
  if (want === "running") {
    updated.startedAt = t.startedAt || atIso;
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = "";
    updated.hold = null;
    updated.readyAt = null;
    updated.abandoned = null;
  } else if (want === "done") {
    // `startedAt` is the RUN's clock: it is stamped by a start (the running transition above, and `linkTaskRun`) and
    // by nothing else. Backfilling it here with the done clock made a row closed by hand before it ever ran claim a
    // zero-length run (round 4: 0 s for jobs that took 20 m 21 s and 14 m 00 s). A row that never started finishes
    // with `startedAt: null`, which readers draw as unknown. `readyAt` is KEPT on a done row: it is how long the
    // reviewer held the work, which is the half of a turnover row's history the done stamp alone does not say.
    updated.startedAt = t.startedAt || null;
    updated.doneAt = atIso;
    updated.doneBy = String(by || "reader");
    updated.reason = clip(String(reason || t.reason || ""), TASK_REASON_MAX);
    updated.hold = null;
  } else if (want === "ready") {
    // Unreachable through the door above, kept complete for a caller that writes the panel's own verdict: the clock
    // starts when the row first reads ready and does not restart on every sweep.
    updated.readyAt = t.readyAt || atIso;
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = clip(String(reason || t.reason || ""), TASK_REASON_MAX);
    updated.hold = null;
    updated.abandoned = null;
  } else if (want === "abandoned") {
    // CLOSED, AND NOT FINISHED (queue row 1779). `doneAt` and `doneBy` are the LANDING's stamps - a row abandoned has
    // no landing to claim and a done clock would read as one more finished row in every report that counts them - so
    // the marker records when and by whom. `startedAt` and `readyAt` are KEPT: they are the history of what the work
    // did before a person dropped it, which is exactly what a reader wants when asking why.
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = abandonWhy;
    updated.hold = null;
    updated.abandoned = normAbandoned({ reason: abandonWhy, at: atIso, by });
  } else if (want === "parked") {
    updated.doneAt = null;
    updated.doneBy = null;
    updated.readyAt = null;
    updated.reason = clip(String(reason || t.reason || ""), TASK_REASON_MAX);
    if (detail !== undefined) updated.detail = clip(String(detail ?? ""), TASK_DETAIL_MAX);
    // The park stamps `since` when the hold MOVES; a park that keeps the same hold (a prose correction, a second press
    // on the same thing) keeps the clock it was parked on, because the row has been held since then, not since now.
    const kept = (claimed?.kind || null) === (t.hold?.kind || null) && (claimed?.value || "") === (t.hold?.value || "") && t.hold?.since;
    updated.hold = claimed ? { kind: claimed.kind, value: claimed.value, since: kept ? t.hold.since : atIso } : null;
    updated.abandoned = null;
  } else {
    // queued: a re-queued task starts clean. attempts is history and survives; the stamps belong to the last try, and
    // a hold belongs to the park it was written for — leaving it behind would make the next park inherit a stale one.
    updated.startedAt = null;
    updated.doneAt = null;
    updated.doneBy = null;
    updated.readyAt = null;
    updated.reason = clip(String(reason || ""), TASK_REASON_MAX);
    updated.hold = null;
    updated.abandoned = null;
  }
  list[i] = updated;
  return { task: updated, tasks: list, changed: true };
}

/**
 * REPAIR a running row nothing is running: the action a STALE label owes a reader (row 570).
 *
 * STALE is a verdict, not a state - it is derived at read time, so no write can clear it. The row is stuck because the
 * file still says `running` while the run it named is gone (or it never named one), and the only doors out were the
 * generic Queue/Done presses, which do not say they repair anything. This transform performs the repair as ONE write:
 * the row goes to `queued` through `setTaskState` (which clears the stamps and the hold a park left), the dead `runId`
 * goes with it, and the reason records what was found. The THREAD history stays: `threads` is the record of what ran
 * and where, and erasing it would hide the very run the reader is being told about.
 *
 * `live` is REQUIRED to be false: a caller with no store cannot prove the row is stale, and a requeue of a live row
 * would take it away from the run that is working. `why` is the sentence the read derived (`staleWhy`), stored as the
 * reason so the next read says where it came from.
 *
 * @returns {{ok: true, task: object, tasks: object[], changed: boolean}|{ok: false, error: string}}
 */
export function requeueStale(tasks, id, { live = null, why = "", by = "reader", at = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const t = list.find((row) => Number(row.id) === Number(id)) || null;
  if (!t) return { ok: false, error: `no task #${id} in this queue` };
  if (t.state !== "running") {
    return { ok: false, error: `#${t.id} is ${t.state}, not a running row - there is no stale run to repair` };
  }
  if (live !== false) {
    return {
      ok: false,
      error: `#${t.id} is still running${why ? ` (${why})` : ""} - a requeue would take a live row away from its run`,
    };
  }
  const reason = `requeued after a stale run: ${String(why || "").trim() || "nothing was running it"}`;
  const moved = setTaskState(list, t.id, "queued", { by, reason, at });
  if (!moved) return { ok: false, error: `no task #${t.id} in this queue` };
  // `runId` is the run the row is ON; a queued row is on none. Leaving the dead id behind would make the next Start
  // read the row as stale again from the same missing run, which is the defect this repair exists to end.
  const repaired = moved.tasks.map((row) => (Number(row.id) === Number(t.id) ? { ...row, runId: null } : row));
  const task = repaired.find((row) => Number(row.id) === Number(t.id)) || null;
  return { ok: true, task, tasks: repaired, changed: true };
}

/**
 * Link one task to the run a SPAWN just cut for it: the worker's thread, the worktree it runs in, `running` and the
 * startedAt stamp, written as ONE record. This is the write a SPAWN owes the queue row it named, and it is here
 * rather than in the caller because the two halves `editTask` (thread, worktree) and `setTaskState` (running) would
 * otherwise be two writes with a crash window between them — the row would name the thread while still reading
 * `queued`, which is the state the next digest has to guess about. One transform, one write, nothing left to edit.
 *
 * The thread is APPENDED to the task's agents, exactly as `editTask` does, so a re-run keeps the run that went
 * before; the legacy `thread` follows the append and names the current agent, which is the run the row is on now. A
 * task with no agent yet
 * takes it as both. `project` travels with the cut for the same reason `worktree` does — this is where the panel
 * learns it — and `startedAt` is the first start, like `setTaskState`'s running transition, with the hold of a
 * park this run releases cleared with the state.
 *
 * `runId` is the RUN this row is handed, and it is the half that makes the row's verdict evidence rather than a name:
 * two records can share one thread, and `runLiveness` reads THIS id's status. The cut and the resume both come
 * through here, so a row that was handed a live retry stops reading the dead attempt it named before.
 *
 * THE TREE THE ROW MOVED TO is appended to `trees` in the SAME transform (`{path, branch, kind, reason, at}`, newest
 * last, see ../row-trees.js): a re-link in the tree the row is already in appends nothing, and `worktree` stays the
 * CURRENT tree so every reader written before the field existed reads unchanged. `kind` is the tree's own word when
 * the caller knows it (the SPAWN's stated kind), never the row's older `kind` copied in as a guess.
 *
 * `repo` is the repository the tree is a clone of (`<owner>/<repo>`), recorded in the same write (queue row 1812):
 * the cut is the one moment the panel has the tree in hand, so the row learns its repository here or not at all - and
 * a row with it recorded can resolve a bare PR number and find a keyed receipt after the tree is gone.
 * @returns {{task: object, tasks: object[], changed: boolean}|null} null when no task has that id
 */
export function linkTaskRun(tasks, id, { thread = null, worktree = null, project = null, repo = null, runId = null, cut = null, kind = null, branch = null, via = null, at = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const t = list[i];
  const thr = clip(String(thread ?? "").trim(), TASK_THREAD_MAX);
  const tree = String(worktree ?? "").trim();
  const name = normProject(project);
  const repoName = normaliseRepoName(repo);
  const run = normRunId(runId);
  const receipt = normCutReceipt(cut);
  // THE KIND OF THE TREE THIS LINK MOVED TO, when the caller knows it: a cut that stated `KIND implementation` has its
  // word on the SPAWN spec, not on the receipt (which carries the tree, branch, run and thread), so the caller hands it
  // here. The row's own `kind` is NOT copied in as a fallback - it states what the row needs, which can be older than
  // this tree, and a wrong kind on a history entry is worse than no kind at all.
  const treeKind = normTaskKind(cut?.kind) || normTaskKind(kind);
  const next = { ...t };
  if (thr) {
    next.threads = normThreads(t.thread, [...(t.threads || []), thr]);
    // WHICH RUN THIS AGENT WAS LINKED FOR, in the same write that appends it: the pair is what lets a later read name
    // the attempt on a row with nothing live to resolve against (`threadOfRun`). A link that names no run writes
    // nothing, because an agent nobody can place must not read as one claiming a run.
    if (run) next.threadRuns = { ...(taskThreadRuns(t) || {}), [thr]: run };
    // The legacy field follows the new agent: it names the attempt the row is on NOW, so a re-link moves it off the
    // attempt that died (queue row 1189). A link IS a run starting - the state moves with it below - so a row still
    // going follows it; the DONE-row case is the edit door's, where no run starts (see `editTask`).
    next.thread = next.threads.at(-1) || null;
    // WHICH TREE THIS AGENT RAN IN, written the one moment the panel knows all three: the thread, its worktree and
    // its project. `worktree` below moves with the newest link, so this is the only place the tree of an earlier
    // agent survives - and the card's agent line is what reads it (see `agentRowsFor`). A link with no tree to give
    // leaves whatever was recorded for this thread alone.
    if (tree) {
      const known = normThreadTrees(t.threadTrees, next.threads) || {};
      const prev = known[thr] || {};
      const project = name || prev.project || null;
      next.threadTrees = { ...known, [thr]: project ? { path: tree, project } : { path: tree } };
    }
    // THE ATTEMPT, in the SAME write as the thread it belongs to (queue row 1201). One record of the cut that started
    // this run - thread, tree, branch, gateway run, instant - so the card can draw the live attempt on ANY row, keyed
    // or keyless, and fold the ones before it. `via` says how the row was named on the line (`task`, `row`, `prose`,
    // `in`), which is what tells a later reconciliation how the link was made without re-reading the line.
    // The branch is the CUT's own: the receipt's when the cut completed one, and the branch the caller knows (the job's
    // own, or the SPAWN IN target's) when the receipt could not be made - a run that started is an attempt whatever the
    // receipt says, and its branch must not vanish with it.
    const attemptBranch = String(receipt?.branch || branch || "").trim() || null;
    // The count `attempts` is NOT touched here: it is the settle's own number (how many times the row was handed back
    // to the queue), and a link that bumped it would make the first requeue read as a second start. The attempt LIST is
    // the record of the runs; the count stays the record of the decisions.
    next.runAttempts = noteAttempt(t.runAttempts, { thread: thr, tree: tree || null, branch: attemptBranch, runId: run, at: nowIso(at), via });
  }
  // The RUN, not only the thread: a thread can hold a failed attempt and a live retry at once, and the row's stale
  // verdict is derived from this id's status (see `runLiveness`). A caller with no id to give - a store row the
  // gateway never admitted - leaves the old one in place rather than erasing it, exactly as `project` does.
  if (run) next.runId = run;
  if (tree) {
    // THE WALK, written in the SAME transform as the move it records: `worktree` is the row's CURRENT tree and `trees`
    // is every tree it passed through, newest last (lib/row-trees.js). A re-link in the tree the row is already in
    // appends nothing - the entry is for a MOVE - and the cutoff keeps the newest entries a later reuse decision reads
    // first. The reason names the passage: the cut that made the branch, or the run that carried the row into it.
    const reason = receipt ? `the cut into ${receipt.branch}` : run ? `the run ${run}` : "the run that carried it";
    const walked = noteTree(t.trees, { path: tree, branch: receipt?.branch || null, kind: treeKind, reason, at }, { currentPath: t.worktree });
    if (walked) next.trees = walked;
    next.worktree = tree;
  }
  // THE RECEIPT, in the SAME write as the thread and the run: this is the one moment the tree, the branch, the run
  // and the thread are all known, so the row learns them here or not at all. A caller with no receipt leaves whatever
  // the row carried - a resume is not a cut and must not erase the cut that made the tree.
  if (receipt) next.cut = receipt;
  // The cut is the ONE moment the panel knows which project this work is in, so the row is stamped here rather than
  // left to be derived from a tree path later. A caller with nothing to say leaves the field as it was.
  if (name) next.project = name;
  // THE REPOSITORY, stamped in the same write and for the same reason (queue row 1812): the project's name is not its
  // remote, and a row whose tree has since been reaped or settled cannot answer `repoKeyOfTree` any more - so the one
  // instant the cut has the tree in hand is when its `owner/repo` is recorded, and every later validator (a bare PR
  // number, a receipt keyed by repository) reads the row instead of the filesystem. A caller with nothing to say
  // leaves the field as it was: a resume is not a cut and must not erase what the cut recorded.
  if (repoName) next.repo = repoName;
  // A LINK FILLS FACTS; it is not a state transition. A row that is parked, or carries a hold, keeps its state, its
  // reason and its hold: the park was written while this spawn was being linked (the gate could not be read, the
  // worktree was in use), and writing `running` here erased the decision with no one left to re-read it. The spawn
  // that released the park did so through the park's own release path, which is what moves the row.
  const parkKept = t.state === "parked" || Boolean(normHold(t.hold));
  next.startedAt = t.startedAt || nowIso(at);
  if (!parkKept) {
    next.state = "running";
    next.doneAt = null;
    next.doneBy = null;
    // A run starting on a row that was waiting on a reviewer is the row going back to work: the READY clock belongs
    // to the wait that just ended, not to the run.
    next.readyAt = null;
    next.reason = "";
    next.hold = null;
  }
  list[i] = next;
  return { task: next, tasks: list, changed: true };
}

/**
 * Hand one task to another owner. The move is recorded on the task (movedFrom) as well as in the journal: an assistant
 * reading its queue after a restart has to be able to see that the work came to it from somewhere, or it will treat
 * another assistant's half-done task as its own idea.
 *
 * This is the RECORD half of a Move. The record half alone was the whole of it once, and that was the defect: a task
 * handed to Assistant #2 kept sitting in Assistant #1's file with a new `owner` field, so the assistant it was moved to
 * never saw it and the one it left still carried it. The file half is `adoptTask` below — the caller records the move
 * here and then moves the record across, so the two cannot disagree about where the task lives.
 * @returns {{task: object, tasks: object[], changed: boolean}|null}
 */
export function reassignTask(tasks, id, owner, { by = "reader", at = new Date(), from = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const want = String(owner || "").trim();
  if (!want) {
    const e = new Error("reassigning a task needs an owner");
    e.code = "queue-owner";
    throw e;
  }
  const t = list[i];
  if (String(t.owner || "") === want) return { task: t, tasks: list, changed: false };
  const updated = {
    ...t,
    owner: want,
    // `from` is the queue the task was read out of, named by the caller that owns the file: a task added before it
    // carried an `owner` would otherwise record `from: null`, and a hand-over whose audit line cannot say where the
    // work came from is not a record of the move.
    movedFrom: [...t.movedFrom, { from: String(from || t.owner || "").trim() || null, to: want, by: String(by || "reader"), at: nowIso(at) }].slice(-MOVED_MAX),
  };
  list[i] = updated;
  return { task: updated, tasks: list, changed: true };
}

/**
 * Adopt a task into ANOTHER assistant's queue — the file half of a Move. The record comes in exactly as the owner's own
 * queue held it (state, thread, files, attempts and the `movedFrom` entry `reassignTask` just wrote all travel), with
 * one thing new: its id. Ids are per file and the target has never handed this one out, so the task enters under the
 * target's own `nextId` rather than colliding with a row that is already there.
 *
 * The task keeps its state on purpose: a running task handed over is still running, and a parked one is still blocked
 * for the reason it recorded. The move is about whose queue carries it, not about restarting it.
 * @returns {{task: object, tasks: object[], nextId: number, fromId: number}|null}
 */
export function adoptTask(tasks, task, { nextId = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const src = task && typeof task === "object" ? task : null;
  if (!src) return null;
  const base = Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1);
  // A `task` hold names a ROW in the queue it was written in, and ids are per file: #60 in Assistant #1's queue is not
  // #60 in #2's, so carrying the hold across would park the moved row on a stranger. Thread, job and path holds name
  // things outside the file and travel intact.
  const hold = src.hold && src.hold.kind === "task" ? null : src.hold;
  const copied = pickTask({ ...src, id: base, hold });
  // A record with no title is not a task (pickTask drops it), and filing one would put a nameless row in a queue whose
  // whole job is "what am I carrying".
  if (!copied) return null;
  list.push(copied);
  return { task: copied, tasks: capTasks(list), nextId: base + 1, fromId: Number(src.id) || null };
}

/** Remove one task. Deleting is a real delete: a removed task leaves no ghost in the digest. */
export function deleteTask(tasks, id) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const [task] = list.splice(i, 1);
  return { task, tasks: list };
}

/**
 * Put the queue in the READER's order — the whole visible id list, applied in one pass.
 *
 * This is the write half of the pane's drag, and it is deliberately one call over one list rather than "move task N
 * after task M": two single moves leave a moment where the queue is neither order, and a repaint in that moment
 * shows a list the reader never arranged. Every listed row gets `order` = its position (1-based); a row the caller
 * did not list keeps whatever it carried.
 *
 * Three refusals, each because the list describes something the pane cannot draw or the queue cannot honour:
 *
 *   - an id that is not in this queue, or the same id twice — the list is the queue, so it has to be that queue;
 *   - a list that crosses a state BUCKET (a queued row above a running one, a done row anywhere but last) — the pane
 *     groups by state first and the drag only moves a card inside its own group, so such a list is a caller's bug,
 *     not an order;
 *   - a queued row dragged above a row it HOLDS for (`hold.kind === "task"`, the target still open) — the blocked
 *     rule. A hold whose target is gone or done no longer holds, so it blocks nothing.
 *
 * The caller writes the returned array once (`writeQueueFile`), which is what makes the reorder atomic on disk.
 * @returns {{tasks: object[], order: number[], changed: boolean}}
 */
export function reorderTasks(tasks, ids) {
  const list = Array.isArray(tasks) ? tasks : [];
  const wanted = (Array.isArray(ids) ? ids : []).map((v) => Number(v));
  const refuse = (msg) => Object.assign(new Error(msg), { code: "queue-order" });
  if (!wanted.length) throw refuse("a reorder needs the full ordered id list");
  if (wanted.some((n) => !Number.isInteger(n) || n <= 0)) throw refuse(`a reorder names task ids — got ${JSON.stringify(ids)}`);
  if (new Set(wanted).size !== wanted.length) throw refuse("a reorder lists a task twice");
  const byId = new Map(list.map((t) => [Number(t.id), t]));
  for (const id of wanted) if (!byId.has(id)) throw refuse(`no task #${id} in this queue`);
  let bucket = -1;
  let prev = null;
  for (const id of wanted) {
    const t = byId.get(id);
    const b = TASK_BUCKET[t.state] ?? 9;
    if (b < bucket) throw refuse(`#${id} is ${t.state} — it cannot be listed after #${prev.id} (${prev.state})`);
    bucket = b;
    prev = t;
  }
  const pos = new Map(wanted.map((id, i) => [id, i]));
  for (const id of wanted) {
    const t = byId.get(id);
    if (t.state !== "queued" || t.hold?.kind !== "task") continue;
    const target = holdTaskId(t.hold.value);
    const held = target ? byId.get(target) : null;
    if (!held || held.state === "done") continue;
    if (pos.get(id) < pos.get(target)) throw refuse(`#${id} is held by #${target} — it cannot go above it`);
  }
  let changed = false;
  const next = list.map((t) => {
    const at = pos.has(Number(t.id)) ? pos.get(Number(t.id)) + 1 : t.order;
    if (!at || at === t.order) return t;
    changed = true;
    return { ...t, order: at };
  });
  return { tasks: next, order: wanted, changed };
}

// ---- the HTTP surface ---------------------------------------------------------------------------------
//
// The routes for this prefix live in routes/assistant-queue.js now (step 8 of docs/reports/module-map-2026-11-07.html:
// one route prefix per file, mounted from a table in server.js). The handler was lifted verbatim and still takes the
// transport helpers from the composition root, so the split costs this module nothing: the schema, the transitions and
// the file all stay here, and a test drives the adapter with stubs exactly as it drove it from this file.
