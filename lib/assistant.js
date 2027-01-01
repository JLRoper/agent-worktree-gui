// The board's assistant.
//
// Two layers, deliberately:
//
//   1. A sentry that runs in this process on its own clock, over the job summaries the panel already
//      holds. It costs nothing and it is always awake. Its whole job is to turn "something looks off"
//      into a small, specific claim with evidence attached: the same terminal call five times, the same
//      error four times, two agents in one tree, a question nobody answered.
//   2. One Hermes thread the reader talks to, which is a normal agent card (console, reply box, steer)
//      rendered inside the floating assistant panel. It is woken with a digest when a rule says so, or
//      when the reader asks it something.
//
// The sentry never acts on a worker by itself. Every action it can take is a *draft* until the reader
// sets a more aggressive autonomy, and an approval is never answerable from here at all - that boundary
// is the gateway's, and this module does not have a code path for it.
//
// The scratchpad (watches, standing rules, freeform notes, the journal) is one JSON file beside the job
// store, so it survives a restart, and a second panel instance with its own config keeps its own.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { panelChildren, SCOPE_PANEL } from "./child-tree.js";
import { treeFactsWorkers } from "./tree-facts-workers.js";
import { readStagePin } from "./pipeline-git-workers.js";
import { syncTiming } from "./sync-timing.js";
// The row close's container gate: a container the row's tree left running is a reason to refuse the close, unless
// the close sentence names it and says why it stays (lib/container-teardown.js `closeGate`).
import { closeGate } from "./container-teardown.js";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
// Where the panel's state lives, resolved once: the scratchpad and the charter are two of its files.
import { statePaths } from "./paths.js";
// WHICH REPOSITORY A TREE IS A CLONE OF, read at the cut and recorded on the row (queue row 1812): the panel has the
// tree in hand exactly once, and a row that keeps the answer can resolve a bare PR number and find a keyed receipt
// after the tree is gone.
import { repoKeyOfTree } from "./landing-receipt.js";
// The browser's own attachment line, built and read on this side of the wire: a turn that carried a file has to
// hand it to the worker it spawns, and the one path that may ever be handed on is one inside the attachments
// directory this panel stores uploads in.
import { droppedAttachmentLine, inheritAttachments, inheritanceBlock, parseAttachmentBlock, stripAttachmentLines } from "./attachments.js";
// "Is this directory a tree of its own?" — the question a reply's cwd has to answer before a run is started there.
// The directory a reply runs in used to be a `stat().isDirectory()` test, which a released tree's leftover folder passes.
import { replyTree, treeOnDisk } from "./own-tree.js";
// The run's own directory, not the card's owner field: a card the old attach fallback filed on a parent checkout
// must never be read as working there (lib/job-trees.js has the case). Every "which tree is this run in" answer in
// this file comes from jobTreePath.
import { filedOwnerPath, jobTreePath, projectForTree } from "./job-trees.js";
// Where an answered clarify card's answer LANDS (lib/clarify-answer.js): the asking thread by default, a reply
// on it when the parked run has ended, and a new session only when the caller says the answer changes gear.
import { answerDelivery, answerTurnText, deliveryLine, lateAnswerTurnText, resumeEndingFor } from "./clarify-answer.js";
import { ownerRoute } from "./clarify-owner.js";
import {
  AGGRESSIVE,
  AGGRESSIVE_KEYS,
  AGGRESSIVE_RULE_IDS,
  AGGRESSIVE_RULE_LEVEL,
  ALERT_CAP,
  ASK_TEXT_CAP,
  AUTONOMY,
  CHARTER_FILE,
  CLARIFY_REASK_AFTER_MS,
  CLARIFY_REASK_EVERY_MS,
  COMMAND_AUDIT_MODES,
  DEFAULTS,
  ESCALATIONS,
  JOURNAL_CAP,
  MAX_LINES,
  NOTE_LINE_CAP,
  NOTE_TEXT_CAP,
  NOTES_CAP,
  RULE_DEFS,
  SETTINGS_SCOPE,
  SPAWN_INTENT_CAP,
  SPAWN_MODES,
  SPAWN_WATCH_MS,
  num,
  pickRules,
  pickSettings,
  stripConfig,
} from "./assistant/config.js";
import { announceText as watchdogAnnounceText, withOwner } from "./panel-watch.js";
// The loop wake: what a repeated call becomes when it is handed to `fired` (row #904). The detection and the
// evidence live in their own module so they can be driven without a panel.
import { loopWakesOf } from "./loop-wake.js";
// The machine watchdog's own verdict (queue row 1574): the scheduled task that proves the event loop ticks
// records its result in Task Scheduler, and this is the read that carries a non-zero one onto the board.
import { pollWatchdogResult } from "./watchdog-result.js";
import {
  awaitsPerson,
  clip,
  detectCycle,
  detectErrorRepeat,
  detectRepeat,
  endedAtMs,
  isFailureLine,
  isLive,
  lastLine,
  lastProse,
  minutes,
  nameOf,
  newerTurn,
  normPath,
  nowIso,
  parseToolLine,
  reasonOf,
  toolSigs,
  treeTail,
  turnFailure,
  turnProse,
} from "./assistant/read.js";
// THE CALL IN FLIGHT (queue row 1569): the one clock a talking gateway cannot reset. `supervise()` reads it below,
// and `silentLiveTurn` (which the cadence, the wake admission and `staleTurnsOf` ask) reads the same rule, so the
// stop and the clock behind it can no longer disagree about whether a turn is moving.
import { callAllowanceMs, callInFlight } from "./stale-record.js";
// The board's digest as an append-only tail: the message builder, the per-item state token, the transcript file and
// the read tool behind a pointer. `lib/assistant.js` owns WHICH items and WHEN the message is appended; this module
// owns the shape and the comparison, so a test can drive all of it without a panel.
import {
  LIVE_RUNS_LINE,
  appendDigestMessage,
  buildDigestMessage,
  digestPathOf,
  itemStateOf,
  itemTextOf,
  readDigestTail,
  readTurn as readTurnAt,
} from "./assistant/digest-tail.js";
import { looksLikeBareWork, looksLikeQuestion, matchRule, pickChoice } from "./assistant/match.js";
// The three outcomes of a status read, as one predicate: an `unknown` card owes the gateway an answer and is
// neither live nor settled (queue row 1222). The watch layer reads the summary shape, which is why the predicate
// knows both names for the pending marker.
import { owesLivenessAnswer } from "./live-status.js";
import { actionGrammar, parseActions, SPAWN_PROMPT_CAP } from "./assistant/actions.js";
import {
  COMMAND_AUDIT_CAP,
  COMMAND_AUDIT_WINDOW_MS,
  claimLine,
  gaps as auditGaps,
  newAudit,
  scanCommands,
  settleLine,
} from "./assistant/audit.js";
import { CARRIED_CAP, readAssistantFile, writeAssistantFile } from "./assistant/store-file.js";
// THE CONTINUE A CAPPED ROW OFFERS (queue row 1625). The cap's own record is read through lib/run-cap.js (the same
// function the settle and the queue row use, so the count on the card and the count in the brief cannot differ), and
// the brief is written by lib/continue-brief.js - facts only, never prose.
import { capOf } from "./run-cap.js";
import { CONTINUE_LABEL, continueBrief, continueReason } from "./continue-brief.js";
// The command audit store: one durable entry per action line, journalled before the effect and reconciled by
// reading the stores back. Separate from the per-turn ledger in ./assistant/audit.js, which counts outcomes the
// carrying code reports; this one never trusts a reply.
import { CommandAuditStore } from "./assistant/command-audit.js";
// The refusal's ONE sentence: the card, the preamble and the repair wake print the same one (queue row 1085).
import { spawnRemedySentence } from "./assistant/spawn-remedy.js";
import { judgeLanded, mergedPr } from "./assistant/landed.js";
// One assistant's own profile — its knobs, its rule levels and its default role prompt — as a file beside its
// charter. This module owns the shape and the writer; the class below owns WHICH assistant a read or a write is for.
import { EMPTY_PROFILE, PROMPT_CAP, dropLegacyDock, pickEscalation, pickProfile, pickPromptBy, pickWakeEvery, profileRelFor, readLegacyDock, readProfileFile, writeProfileFile } from "./assistant/profile.js";
// The queue sweep's cadence: its three stored fields, the arithmetic that moves the interval, and the named refusal
// every writer of those fields reads. Imported here because this file owns the profile write and the pane's record.
import { SWEEP_FIELDS, sweepBounds, sweepFieldsFor, sweepPatchRefusal, storedSweepValue } from "./assistant/sweep-backoff.js";
import { pickWakeTimes, wakeTimesRefusal } from "./assistant/wake-times.js";
// The one resolver from an assistant's gateway profile name to the base and the key reference its turns run on.
import { pickGatewayProfile } from "./gateway-profile.js";
// `charterMetaFor` is aliased at the import: the class has a METHOD of that name (one assistant's meta, resolved
// from its own file), and two identical names in one module is how a call meant for the helper ends up reading
// Assistant #1's charter while asking about Assistant #2's. The alias makes which one is meant unambiguous.
import { appendCharterEntry, charterMetaFor as charterMetaOf, readCharterFile, writeCharterFile } from "./assistant/charter-file.js";
// One assistant's scratchpad, beside its charter. #1's notes stay the `notes` string in assistant.json (unmigrated,
// see ./assistant/profile.js for the same rule); every other assistant owns notes.md, read and written by that
// assistant's turn only.
import { appendNoteLine, clipNoteLine, clipStoredLines, clippedNoteIds, fitNotesText, noteLines, notesRelFor, notesRuleFor, readNotesFile, seedNotesFile, writeNotesFile, NOTE_BULLET } from "./assistant/notes-file.js";
import { CHARTER_MAX_CHARS, appendEntry, carryDurableSections, entryPresent, seedCharter } from "./charter.js";
// AN ARM'S ASSISTANT STATE IS SEEDED FROM THE LIVE STORE IT IS AN ARM OF (queue row 1650). A run's turns are served
// by a panel instance of their own, under `<scratch>/<runId>/arm`, and that instance used to come up on an empty
// scaffold: a SPAWN naming a row the live store held was refused as if the row did not exist. The seed runs once, at
// boot, and the refusal's evidence comes from the same module so the two cannot disagree about which store is which.
import { armLinkFor, armQueueFacts, seedArmState as seedArmFromLive } from "./arm-state.js";
// The reader's per-project landing rules (config.json's `projects[].landingRules`): the board assistant is told
// each project's pattern beside its standing rules, because it writes the briefs those projects' workers run on.
// Not lib/project-rules.js - that is the projects[].rules store the board's rules bar draws.
import { projectRulesPreambleLines } from "./project-landing-rules.js";
// The role library (a named charter with one line of remit) and the assistant records (a thread plus the role it
// runs). Both are read at boot, and both treat the FILE as the authority: a second surface can edit a role's
// charter while this process is up, exactly as it can edit Assistant #1's.
import {
  ASSISTANT_AGENT_MANAGER_ID,
  ASSISTANT_DIRECTOR_ID,
  ASSISTANT_DIRECTOR_WAKE_MINUTES,
  RETIRED_ROLE_IDS,
  createRole,
  deleteRole as deleteRoleFrom,
  findRole,
  readRolesFile,
  roleMeta,
  rolesMeta as rolesMetaOf,
  writeRole,
} from "./roles.js";
import {
  ASSISTANT_MAX,
  PRIMARY_ASSISTANT,
  assistantsRunning,
  repointRetiredRoles,
  PRIMARY_THREAD,
  RULE_MAX,
  assistantNumber,
  charterRelFor,
  findAssistant,
  isAssistantId,
  nextAssistantRecord,
  pickAssistantName,
  readAssistantsFile,
  restartedThreadFor,
  threadFor,
  threadGenOf,
  writeAssistantsFile,
} from "./assistants.js";
import { commitsLine, completionEvidence, durationText, renderCompletionNotice, terminalKey, wordForStatus } from "./completion.js";
import { MESSAGE_CAP, MESSAGE_KINDS, MESSAGE_TEXT_CAP, MESSAGE_WINDOW_DAYS, buildMessages } from "./assistant/messages.js";
// The header search over the assistant's own turns: the searchable fields, the parsed query and the cap's
// preference live in ./assistant/search.js, and the parser and matcher they share with the page are
// public/core/link-search.js.
import { DEFAULT_SEARCH_LIMIT, DEFAULT_SEARCH_SCOPE, searchTurns as searchTurnsInStore } from "./assistant/search.js";
// One assistant's task queue: its own file beside its charter and settings, the transitions, the derived flags
// (stale / conflict) and the compact digest a wake's preamble carries. The file path is resolved HERE because it
// hangs off the charter's directory; everything else lives in ./assistant/queue.js.
import {
  addTask,
  currentThread,
  deleteTask,
  decorateTasks,
  editTask,
  holdIsTestable,
  intersectingFiles,
  linkTaskRun,
  normHold,
  normQueueFile,
  queueCounts,
  queueDigest,
  queuePathOf,
  readQueueFile,
  adoptTask,
  reassignTask,
  requeueStale,
  reorderTasks,
  runIdOfJob,
  runLiveness,
  runOfTask,
  setTaskState,
  settleTasks,
  taskThreads,
  TASK_DETAIL_MAX,
  TASK_HOLD_KINDS,
  TASK_TITLE_MAX,
  writeQueueFile,
} from "./assistant/queue.js";
// The standing rules: the reader's written answers, their cap and the assistant's refinement of its own. The
// LIST's decisions live in ./assistant/rules.js; the two stores those lists sit in (assistant.json and an extra
// assistant's record) stay here, so each method below is the delegation and the module makes the journal, the
// charter entry and the persist on this instance. The list's own API is re-exported at the top of this file, as
// ./assistant/queue.js's constants are from their module, so no import site moves.
import {
  addRuleForRecord,
  addRuleToAssistant,
  briefingRules,
  removeRuleForRecord,
  removeRuleFromAssistant,
  rulesOfAssistant,
  seedEveryAssistantRules,
  seedRulesForRecord,
} from "./assistant/rules.js";
// The prompt's budget: the caps the briefing's sections are reserved against, and the three-turn model the
// Settings -> Prompt tab draws. The constants live beside the rules' own clip so the builder and the picture
// cannot disagree; `promptBudget` below only MEASURES the built text and hands it here.
import {
  PROJECTS_BRIEFING_MAX,
  RULE_BRIEFING_CHARS,
  WATCHES_BRIEFING_MAX,
  WATCH_TEXT_CHARS,
  promptBudgetModel,
} from "./assistant/prompt-budget.js";
// Consolidation: what a rule list becomes when the assistant tidies it under the reader's grant. The LIST's
// decisions - which rules may merge, which may be dropped, which may leave the every-turn tier, what the role
// prompt may say - live in ./assistant/consolidate.js; this class owns the grant on the record, the snapshot
// directory, and the one write each store gets when the pass applies.
import {
  CONSOLIDATION_DIR,
  consolidatePlan,
  grantConsolidation,
  grantOf,
  revokeConsolidation,
  snapshotConsolidation,
} from "./assistant/consolidate.js";
// The wake queue: what a set of wakes becomes and the one turn a batch turns into. The four fields the queue
// lives in (`pendingWake`, `wakeTimer`, `wakes`, `forceSweepFor`) stay on this class, because `state()`, the reset
// route and every harness read them off the instance; the DECISIONS - the budget class, the coalescing window, one
// batch per assistant, the sweep checklist and the words - live in ./assistant/wakes.js. `wake` and `flushWake`
// below are the two delegations, and the module's API is re-exported at the top of this file so no import site
// moves.
import { QUEUE_CADENCE_MINUTES, QUEUE_SWEEP_RULE, flushWakes, wakeAssistant } from "./assistant/wakes.js";
// THE IDLE QUEUE'S WORDS (queue row 1787): the directive a nudge is made of, the aggregate card for rows parked
// on a person or a permission, and the @-mention check the send door refuses on. The decision itself is
// lib/idle-queue.js, taken by the watchdog (lib/panel-watch.js) and delivered here through the Director's door.
import { IDLE_QUEUE_RULE, carriesMention } from "./idle-queue.js";
// Putting a task on a pipeline is the queue's write, so it goes through the same door: the transition lives in
// lib/task-pipeline-assign.js (which reads the bundle the window reads), and `queueMutate` below owns the file, the
// journal and the repaint, exactly as it does for `state` and `reassign`.
import { addTaskOnPipeline, assignTaskPipeline, clearTaskPipeline } from "./task-pipeline-assign.js";
// Driving a task through its pipeline is the queue's OTHER clock: `sweepQueues` asks the driver what a settled stage
// means, and this module answers with new rows and the stage starts it wants — never a file write of its own.
import { capWakeLine, driveTaskPipelines, DRIVE_FAULTS, releaseCapPark, renderDecision, restampRoutePark, routingFingerprint } from "./task-pipeline-drive.js";
// The ledger write at the link: the driver's entry learns its thread and job here, in the same record as the row.
import { recordStageDecision, roundOwesAssembly, settleStageRun } from "./task-pipeline.js";
// The bundle is read per assignment (a reader's re-export is the one they expect), through the loader the window uses.
import { readBundle } from "./pipeline-bundle.js";
// A fan-out's aggregate is git work with a pre-flight, so it lives in its own module and the sweep performs it: the
// driver only ever says "this merge is owed" (lib/pipeline-fanout.js rule 4, lib/pipeline-aggregate.js).
import { aggregateBranches } from "./pipeline-aggregate.js";
import { aggregateMessage, aggregateRecord } from "./pipeline-fanout.js";
// A round's assembly is git work too: one branch cut from the round's frozen parent, every stage run's commit
// cherry-picked onto it in visit order (lib/pipeline-assembly.js). The driver says the assembly is owed; this
// performs it and writes the branch on the row, so the landing step has ONE branch.
import { assembleStages, assemblyMessage, assemblyRecord } from "./pipeline-assembly.js";
// ONE name for every tree a round cuts. The parent tree, each stage child and the branch a stage is cut from are the
// same three strings in every process from the ROUND's own slug and tag (lib/stage-tree-name.js), which is what makes
// a re-run at the same visit land on its own name instead of a `-2` beside it.
import { roundNameOf, stageTreeName } from "./stage-tree-name.js";
// The same names read back from the queue record: which tree each one belongs to, for the chart's rows. The
// server stamps them onto rows in snapshot() so a browser that has never typed a name still paints the round's.
import { RoundNameIndex } from "./round-name-index.js";
import { camelPhrase, phraseRefusal } from "./tree-slug.js";
// The run's wall-clock budget (queue row 915): one reader for the number a queue row, a SPAWN line and the job store
// each state, so the cut cannot send one number while the reap judges another.
import { budgetRefusal, budgetSeconds } from "./run-budget.js";
// The CAPS at the cut (lib/spawn-check.js) need the branch a fresh cut would join: the one the SPAWN names
// (`SPAWN FROM`), or the project's turnover branch for this row's key. Both readings are the project's own records -
// the same `turnoverBranches` list the project settings and lib/jobs.js read - so the cap cannot disagree with the
// container the cut would actually use.
import { isTurnoverBranch, kindMissingRefusal, kindUnknownRefusal, SPAWN_KINDS, kindFromAnswer } from "./branch-kind.js";
// What a refused cut's failure line reads: the refusal's own sentence, marked as a refusal with nothing cut
// (lib/cut-refusal.js). The kind checks below and the cut receipt use it, so a rule that said no never reads as a
// filesystem fault.
import { ERROR_KIND_REFUSED, isPolicyCutRefusal, refusedLine } from "./cut-refusal.js";
import { campaignOwnerRefusal, turnoverBranchesOf, turnoverBranchForKey, turnoverBranchOf, turnoverRowKey } from "./project-turnover.js";
// The waits that belong to a person, and the words an option is offered in, are the JOB STORE's facts: the
// Element room (bottom of this file) reads the same enumeration the card's buttons are drawn from, so "A"
// cannot mean two different things on two surfaces.
// `liveJobsInTree` rides with them: it is the lookup the cut refuses a second worker in a tree on, and this file's
// pre-flight check reads the SAME one rather than filtering the store a second way.
import { liveJobsInTree } from "./jobs.js";
// The checks a SPAWN meets at the cut - the row, the tree a live run holds, the tree that still holds work, and the
// lane a live job's row holds - shared with the pre-flight route, so the route's answer is the cut's answer by
// construction (lib/spawn-check.js).
import { CHECK_HOLD, CHECK_ROW, CHECK_TREE, HOLDER_SOURCE_JOB_STORE, HOLDER_SOURCE_RUNS_API, SPAWN_CUT_WINDOW_MS, TREE_CAP_PER_ASSISTANT, TREE_CAP_PER_BRANCH, cutRefusalFor, dirtyTreeWarning, heldTreeWork, laneRefusal, liveRowHolders, liveRunOfRow, liveRunsOfRow, liveTreeCaps, liveTreeHolders, rootTreeRefusal, rowIsClosed, rowRefusal, sentenceOf, treeCapOrDefault, treeCapRefusal, treeFitnessRefusal, treeKindRefusal, treeLaneRefusal, turnoverLandedRefusal } from "./spawn-check.js";
// The CUT RECEIPT: the files a cut will touch, the record a finished cut writes on its row, the record a refused one
// writes, and the rollback that makes "a tree with no job" impossible. One module, so the transaction in `cutForRow`
// and the test that pins it read the same four functions.
import { cutFileSources, cutFiles, cutReceiptFor, refusedCut, rollbackCut } from "./cut-receipt.js";
// The panel's git runner, for the one call a receipt needs that the job summary cannot answer: the branch an existing
// tree stands on, and the two removals a rollback runs.
import { gitIn } from "./scan.js";
// The reuse policy (queue row 323): the runs-API DEAD verdict that allows a same-tree re-issue, the landed-tree
// refusal an unrelated new row meets, and the coder/reviewer pair that owns two trees on one lineage. The pre-flight
// and the cut read these same functions, so neither can tell a different story about a reuse.
import { CHECK_LANDED, CHECK_STAGE, JUDGED_BY_JOB_STORE, heldRunTreeRefusal, landedTreeCut, reissueRefusal, runVerdict, stagePairFor, stagePairNote } from "./reuse-policy.js";
import { CHECK_REUSE, measureKeyTrees, reuseDecision, reuseKeyPaths, unfitSentence, unfinishedTree } from "./spawn-reuse.js";
import { readSpawnLine } from "./spawn-line.js";
// THE ROW A KEYLESS LINE NAMES IN PROSE (queue row 1201): the `#<id>` mentions a brief carries, split into the ones it
// claims and the ones a clause refuses. Pure, so the cut and the dry run read the same words.
import { rowClaimIn } from "./link-task.js";
// THE ORPHAN RECORD (queue row 1201): the run, its tree and thread, the ids the line named and why none of them was
// linked. One shape for the journal line and for a later reconciliation.
import { orphanCut, orphanCutLine } from "./row-attempts.js";
import { SPAWN_DROPPED_RULE, rowIdNamed, spawnDroppedText } from "./spawn-dropped.js";
// The same target resolution a SPAWN IN cut uses: a worktree directory name, a branch, or a path, matched against
// git's own worktree list. The replay guard asks it too, because a debt may carry a bare name where judgeLanded
// needs a path (see `replayTreeFor`).
import { isAbsoluteish, nameParts, resolveExistingTarget, TREE_RESOLVE_REMEDY as RESOLVE_REMEDY } from "./spawn-target.js";

// THIS file is the path every harness and the page import: `lib/assistant.js`. Each module the shell was
// split into keeps being re-exported from here under the name it was read by, so no import site moves when a
// piece does:
//   - the page's contract - `RULE_DEFS` and the three vocabularies, which `state()` ships to the client;
//   - the detection primitives tools/verify-assistant.mjs drives directly, and its two judgements;
//   - `turnProse`, which tools/verify-action-harvest.mjs reads a turn's prose with;
//   - `parseActions`, read by every harness that drives a finished turn into a board outcome.
export { AUTONOMY, ESCALATIONS, RULE_DEFS, SPAWN_MODES };
export { detectCycle, detectErrorRepeat, detectRepeat, isFailureLine, parseToolLine, turnProse, turnFailure };
export { looksLikeQuestion, matchRule };
export { parseActions };
// The message board: the window, the caps and the vocabulary the tab reads, and the merge itself, which a
// harness can drive with a fabricated store and journal (tools/verify-messages-tab.mjs does exactly that).
export { MESSAGE_CAP, MESSAGE_KINDS, MESSAGE_TEXT_CAP, MESSAGE_WINDOW_DAYS, buildMessages };
// The standing rules: the text cap and the refinement threshold, and the list's own decisions — the duplicate
// check, the assistant's restatement of its own rule, the trade at the cap, the seeding of an extra assistant's
// copy and the resolution of which list belongs to whom. A harness that drives a list directly reads them here.
export {
  RULE_BRIEFING_MAX,
  RULE_REFINE_RATIO,
  RULE_TEXT_MAX,
  addRuleToList,
  briefingRules,
  exactRule,
  refinedRule,
  removeRuleFromList,
  rulesOf,
  seedRulesFrom,
} from "./assistant/rules.js";
// The wake queue: the coalescing window, the budget class and the batch shape, the sweep's checklist, and the
// words a batch is said in. test/queue-sweep.test.js reads the checklist here, at the path the shell has always
// been imported by, and a harness that drives a wake directly reads the rest beside it.
export {
  QUEUE_CADENCE_MINUTES,
  QUEUE_SWEEP_CHECKS,
  QUEUE_SWEEP_RULE,
  WAKE_COALESCE_MS,
  groupWakesByAssistant,
  isSweepBatch,
  isSweepWake,
  wakeHint,
  wakeRules,
  wakeText,
} from "./assistant/wakes.js";

// The Element room: every wait on a person, carried by the bridge the panel already supervises. It moved to
// ./assistant/element.js on 2026-11-28 (the first of this file's four cuts in the module-separation plan) and
// the three names it owns are re-exported here so no import site moves: server.js builds the channel and the
// room from this path, and test/element-assist.test.js drives waitText, createBridgeChannel and ElementChannel
// through it.
export { ElementChannel, createBridgeChannel, waitText } from "./assistant/element.js";

// A fixed thread id, not a generated one: the panel has to find this conversation again after a
// restart (and after a jobs-file reset), and a name derived from the first prompt would not survive
// either. It is still just a Hermes session id like any other.
//
// Assistant #1's thread, and the id every earlier build hard-coded. An assistant created from a role gets the
// next number of its own (`panel-assistant-2`); `threadOf()` is what the code now asks instead of reading this
// constant, and the constant survives for the routes and harnesses that mean THE FIRST assistant specifically.
export const ASSISTANT_THREAD = PRIMARY_THREAD;

// How often the long tier is re-sent to a session whose charter has NOT changed: once every this many turns, as the
// safety net for a model that lost the text anyway (a compaction, a gateway-side rewrite). Every other turn carries a
// one-line marker with the file's sha instead of repeating the whole charter, which is ~20 KB of input per turn for a
// file that changes once in a while. Exported so a test names the interval instead of hard-coding 20 in two places.
export const CHARTER_RESEND_EVERY = 20;

// The model a turn runs on when neither the assistant's settings nor its thread names one: the gateway's own default.
// It is a LITERAL and not an empty string because a model switch has to be comparable: an empty value standing for
// both "no model chosen" and "the default model" would make a switch to or from the default read as no change at all,
// and the charter's send record would hand the new model a marker for text only the old one ever read.
export const CHARTER_MODEL_DEFAULT = "(gateway default)";

// The remedy for a SPAWN whose project this panel does not have. The pre-flight route words the same fix for an unknown
// `?project=` (routes/assistant-spawn-check.js), so a line's dry run and the query pre-flight ask for one thing.
const PROJECT_REMEDY = "name a project the panel has (GET /api/state lists them), or write the project's own path instead";

// THE WAKE A REFUSED LINE SENDS (queue row 1085). A refusal used to reach its author only through the next digest,
// hours later, so the same line shape came back a day later; this rule names the repair turn, and it is NOT in
// SWEEP_WAKE_RULES on purpose - a refusal is an event that happened to the author's own turn, so the hourly sweep
// budget may never drop it.
const REFUSED_COMMAND_RULE = "command-refused";

// How often the default settle notice looks again while it waits for its run's tree to be measured. The measure
// ceiling itself (SETTLE_MEASURE_MS) and the plain-object test beside it moved with the queue's own section to
// ./assistant/queue-ops.js, which exports both back here.
const SETTLE_RETRY_MS = 1_000;
// Never keep a settle queued longer than this: the ceiling above is per measurement, and a job the store drops
// from under it (its card aged out) is not worth a notice built from a stale summary.
const SETTLE_QUEUE_MS = 120_000;

// The four checks every queue-sweep wake carries, and the rule it is filed under, are the wake queue's: they live
// in ./assistant/wakes.js with the batch that appends them, and are re-exported below so no import site moves.

// ---------------------------------------------------------------------------------------------
// Three of this file's four module-separation cuts are wired here, all as base classes, so the moved methods keep
// `this` and no moved line is rewritten:
//   - the assistant thread and its briefing moved to ./assistant/briefing.js on 2026-11-28 (cut 3);
//   - the task queue, queueMutate and the queue sweep moved to ./assistant/queue-ops.js on 2026-11-28 (cut 2), and
//     that class extends the briefing;
//   - the carried-line ledger, the per-turn command audit and applyActions moved to ./assistant/apply.js on
//     2026-11-28 (cut 4), and that class sits between Assistant and the queue, so the chain is
//     Assistant -> AssistantApply -> AssistantQueueOps -> AssistantBriefing.
// `Assistant` is still the one name importers read.
import { AssistantApply } from "./assistant/apply.js";
import { SETTLE_MEASURE_MS, isObject } from "./assistant/queue-ops.js";
// ONE ATTACH DECISION FOR THE ROUTE AND THE CUT (queue row 1198): the reader's initiative tier decides whether a
// filing is a fact or a question, and this module asks the same function POST /api/initiatives/move asks, so the
// panel's own cut can no longer attach silently at a tier where the reader said every attach must wait.
import { moveTreeWithTier } from "./initiative-attach.js";
import { initiativeTierFrom } from "./initiative-permissions.js";

/**
 * The sweep cadence's stored fields after one patch: what the file holds, with everything the patch named replaced,
 * and a `null` (the reader clearing a box) left as the ABSENCE of the key rather than a stored number. `undefined` is
 * what `writeProfileFile` drops, so the two spellings of "not chosen" agree.
 */
function sweepProfileNext(profile = {}, sweepPatch = {}) {
  const next = {};
  const held = { ...sweepFieldsFor(profile), ...sweepPatch };
  for (const field of SWEEP_FIELDS) {
    const value = held[field];
    next[field] = value === null || value === undefined ? undefined : storedSweepValue(field, value);
  }
  return next;
}

/**
 * WHAT ONE SPAWN LINE IS, in the terms the journal, the refusal card and the digest read: the form (SPAWN / SPAWN
 * FROM / SPAWN IN), the parent it names when it names one, the row it names when it names one, and the target.
 *
 * ONE composer, because a refusal written BEFORE the cut (queue row 1038: a row-kind mismatch, refused by
 * `spawnSpecPrep`) and one written AT it (the spawner's own policy refusals) must not describe two different lines -
 * and the command audit matches a refusal's journal line to the line's own text, so two spellings are two lines.
 */
function spawnWhatOf(spec = {}, { taskId = null, rowTokenId = null } = {}) {
  const task = Number(taskId) > 0 ? Number(taskId) : null;
  const row = Number(rowTokenId) > 0 ? Number(rowTokenId) : null;
  return `${spec.existing ? "SPAWN IN" : "SPAWN"}${!spec.existing && spec.from ? ` FROM ${spec.from}` : ""}${task ? ` #${task}` : ""}${row ? ` ROW ${row}` : ""} ${clip(spec.target || spec.project || "(no target)", 80)}`;
}

export class Assistant extends AssistantApply {
  constructor({ config = {}, jobs, getProjects = () => [], getRows = () => [], getRowsVersion = null, getChildren = () => ({}), spawner = null, locks = null, initiatives = null, waves = null, permissionStatus = null, readPr = null, initiativeTier = null, remoteWrites = null, onEvent = () => {}, onLog = () => {}, onRestart = null, now = null } = {}) {
    super();
    this.config = config;
    this.jobs = jobs;
    // The clock the two spawn watchdogs read, and nothing else. Injected so the 2-minute escalations can be
    // driven without a wall-clock sleep; absent, it is the real clock. Every other rule keeps `Date.now()`,
    // because a test that shifted the whole sentry would have to fabricate every other rule's timing too.
    this.clock = typeof now === "function" ? now : () => Date.now();
    // What the assistant may cut a worktree in, and the one function that can do it. Both are injected:
    // this module decides WHEN, the server owns HOW (the project registry, the gateway probe, `git worktree add`).
    this.getProjects = getProjects;
    // Scanned worktree rows (dirty files, commits ahead, verdict) and the delegated children of live threads.
    // Both come from the panel's own findings rather than a second git or sqlite implementation.
    this.getRows = getRows;
    // THE ROW STORE'S WRITE COUNTER (lib/store.js `generation`), read by the queue sweep's reuse signal
    // (lib/assistant/queue-ops.js `sweepSignals`): a sweep reuses its last job/row snapshot only while
    // this number and the job store's `revision` both stand still. Absent - a test's rows, a host that
    // wired nothing - the signal answers null and the sweep never reuses, exactly as before the memo.
    this.getRowsVersion = typeof getRowsVersion === "function" ? getRowsVersion : null;
    this.getChildren = getChildren;
    // The one act this module cannot perform itself: `request()` on the server's restart controller,
    // handed the RESTART lines a finished turn wrote (see `harvest`).
    this.onRestart = typeof onRestart === "function" ? onRestart : null;
    this.spawner = spawner;
    // The reader's per-tree OWNER store (lib/locks.js `owners`), injected rather than imported: this module decides
    // WHICH assistant a run belongs to, the server owns where that answer is kept. Absence answers null, which is
    // Assistant #1 -- the same absence the row's owner cell draws.
    this.locks = locks || null;
    // The initiatives store (lib/initiatives.js), injected for the same reason `locks` is: the store owns where a
    // note is kept, and this module owns WHEN one is written - a turn's `INITIATIVE NOTE` line at harvest. Absent, the
    // line is refused by name in the journal rather than silently dropped (see `applyActions`).
    this.initiatives = initiatives || null;
    // THE WAVE STORE (lib/waves.js), injected for the same reason `initiatives` is: a wave record is the only place
    // the panel knows which initiative a wave belongs to, and the cut's own filing (R3's first step, `linkSpawnTask`)
    // reads it there. Absent, a cut whose row names a wave files nothing and the journal says so.
    this.waves = waves || null;
    // THE READER'S INITIATIVE TIER and the dock a question about a filing goes to (queue row 1198). The tier is a
    // function because the reader can change it between cuts; absent, it is read from the same config key the settings
    // route writes (`initiativePermissions`), with the store's own strict default when that key is absent. The dock is
    // the panel's `RemoteWrites`; absent, a tier that asks cannot be honoured and the filing is refused by name rather
    // than written behind the reader's back.
    this.initiativeTier = typeof initiativeTier === "function" ? initiativeTier : null;
    this.remoteWrites = remoteWrites && typeof remoteWrites.request === "function" ? remoteWrites : null;
    this.onEvent = onEvent;
    this.onLog = onLog;
    // WHAT A ROW PARKED ON A PERMISSION RECORD IS WAITING ON. Injected for the same reason `spawner` is: this module
    // decides WHEN a row is held, the composition root owns where a permission record lives (lib/remote-writes.js).
    // Absent, a `permission` hold reads `held: null` (unchecked) and nothing is released on a card nobody can read.
    this.permissionStatus = typeof permissionStatus === "function" ? permissionStatus : null;
    // THE PR RE-READ the settle makes when a cached MERGED verdict has gone stale (`{ number, project }` -> the PR's
    // own state and head). Injected for the same reason: this module decides WHEN a row's cached word must be put to
    // the host again, and the composition root owns how a host is asked. Absent, a stale MERGED verdict never closes a
    // row - the honest reading of a reader that answered nothing.
    this.readPr = typeof readPr === "function" ? readPr : null;
    // Both files are state, and lib/paths.js owns where state lives: the scratchpad and the continuity file sit
    // beside the job store, which is inside the panel's data directory and never inside a checkout. Computing that
    // here from `config.jobsFile` again is how two answers to one question drift apart.
    const own = statePaths(config);
    this.file = own.assistantFile;
    // THE COMMAND AUDIT STORE. One entry per action line a turn writes, journalled before the panel acts on it and
    // reconciled after the harvest by reading the stores back. It lives beside assistant.json, outside every
    // checkout, and it writes itself on every journal and reconcile: the intent has to be on disk BEFORE the effect,
    // which is the whole reason it is not a field in the debounced assistant file.
    this.commandAuditFile = own.commandAuditFile;
    this.commandAudit = new CommandAuditStore({
      file: this.commandAuditFile,
      log: (message) => this.onLog(message),
      now: () => this.nowMs(),
    });
    // The one directory this panel stores a reader's uploads in (POST /api/attachments). A SPAWN inherits a path
    // only from inside it — see `spawnInheritance` — so this is the boundary, and it is resolved the same way the
    // upload route resolves it rather than from a second reading of config.json.
    this.attachmentsDir = own.attachmentsDir;
    // The continuity file, beside its scratchpad for the same reason. Seeded on first boot from the rules and
    // notes that store already holds (see `loadCharter`).
    this.charterFile = own.charterFile;
    // The role library and the assistant records. The charter above is Assistant #1's own copy; a role holds the
    // same kind of text under a name and a remit, and an extra assistant gets a copy of the role it was made from.
    this.rolesFile = own.rolesFile;
    this.assistantsFile = own.assistantsFile;
    this.roles = [];
    this.assistants = [];
    this.rolesSeeded = false;
    this.assistantsSeeded = false;
    // The retired role ids this boot's library still carries (lib/roles.js `readRolesFile` answers them). `retireRoles`
    // re-points the roster off each and then deletes it; empty on a store that has already been upgraded.
    this.retiredRoleIds = [];
    // One settings file per assistant, beside that assistant's charter (./assistant/profile.js). Read through
    // `profileOf`, which caches the read: the page asks for every assistant's knobs on a board repaint, and a
    // preamble is built once per turn, so a second read of a file nothing changed buys nothing. `profileErrors`
    // is what the boot log carries when a file could not be read, rather than an assistant that silently looks
    // untouched.
    this.profiles = new Map();
    this.profileErrors = new Map();
    // The chart's names are write-through locally and refreshed off-thread for external queue edits.
    this.roundNameIndex = new RoundNameIndex({ files: () => this.assistants.map((rec) => this.queuePathOf(rec)).filter(Boolean) });
    this.queueSweepPending = null;
    this.queueSweepNext = null;
    // The per-assistant frames a previous build's files still carry (lib/assistant/profile.js `readLegacyDock`).
    // Filled by `loadProfiles`, emptied by `retireDockField`, and served only so the page can migrate the value
    // into the panel's own `dockMode` — the pane's geometry never reads it.
    this.dockLegacy = {};
    // The base is what the panel boots with: the built-in defaults, with config.json's optional `assistant`
    // block over them. It is kept beside the live settings because "absent" needs somewhere to fall back to
    // when aggressive mode deletes a key it recorded as absent — the value to use is the base's, not whatever
    // the profile wrote.
    this.baseSettings = { ...DEFAULTS, ...(config.assistant && typeof config.assistant === "object" ? stripConfig(config.assistant) : {}), rules: { ...DEFAULTS.rules } };
    this.settings = { ...this.baseSettings };
    // Which knobs the persisted file actually carries. An absent key stays absent through a write, so it keeps
    // falling back to the base instead of being frozen at whatever the default was the day it was first seen.
    // A first boot has nothing on disk and therefore nothing explicit: the file records what the reader sets,
    // not a copy of today's defaults.
    this.settingsExplicit = { settings: new Set(), rules: new Set() };
    // Aggressive mode's own record. `saved` holds, for every key the profile writes, whether it existed before
    // and exactly what it was; a key that did not exist is `{ present: false }` and is DELETED again on the way
    // out. It is read from and written to assistant.json, so a restart between the two presses changes nothing.
    this.aggressive = { on: false, at: null, saved: { settings: {}, rules: {} }, incomplete: false };
    this.notes = "";
    this.charter = "";
    this.charterSeeded = false;
    this.rules = [];
    this.watches = [];
    this.alerts = [];
    this.journal = [];
    // The journal's id counter, carried across restarts in assistant.json beside the entries. A cut pad line names
    // its NOTE's entry by this id, so the number must never be reused after the list's 300-entry cap ages an entry
    // out; it is a counter, not a length.
    this.journalSeq = 0;
    // Per-assistant hourly sweep wake timestamps (`assistantId -> number[]`). The `wakes` getter/setter below keeps
    // backward compatibility for callers and tests that inspect or seed Assistant #1's ledger directly.
    this.wakesByAssistant = new Map();
    this.pendingWake = [];
    this.wakeTimer = null;
    // Wakes a reset dropped are re-derivable from the board, and the first sentry pass after a reset must be allowed
    // to say so even when the hourly sweep budget is spent: the reset adds this assistant's id here and `wake()`
    // spends the flag on that assistant's next sweep. One-shot, runtime only — a restart does not need it.
    this.forceSweepFor = new Set();
    // Turns whose written actions have already been carried out. A finished turn is re-emitted whenever its
    // Hermes title lands (`sweepTitles`) or the panel reloads the job store, and re-reading its SPAWN/TO/NOTE
    // lines then would start a second worker or re-open a card the reader already answered.
    this.harvested = new Set();
    // The refused lines a repair turn has already gone out for, keyed `<turn>|<verb>|<raw line>` (queue row 1085).
    // The durable half of the same fact is `remedyWokeAt` on the line's command audit entry; this set answers the
    // case where the audit is switched off, and it is what makes a re-harvest of one turn one wake and not two.
    this.refusalWakes = new Set();
    // The SPAWN-family lines that became nothing and have already woken their author (queue row 1100), keyed
    // `<turn>|<raw line>`. The durable half of the same fact is `droppedWokeAt` on the line's command audit entry,
    // and the refusal door reads that same field, so a line refused and then judged again is one wake and not two.
    this.droppedSpawnWakes = new Set();
    // The carried-line ledger: one record per QUEUE, MESSAGE or TO line whose carrying has already been decided,
    // keyed by the turn that wrote it and the line's place in that turn (`<job id>|to|<index>`). `harvested` above is
    // the fast path and a WINDOW - 50 ids, evicted in harvest order - so a re-read of an aged-out turn runs every
    // one of its lines again: that is how five texts became eighteen rows and two real turns on 2026-11-07, and how
    // the 05:26:25Z boot re-delivered two old TO lines and started two runs on one thread. This list is the durable
    // half. A QUEUE line also writes its key into the row it filed, so the row can answer even when this list has
    // been pruned or restored from an older copy; MESSAGE and TO have no row, so this is their only record
    // (see `carryKeyFor` / `carriedLine` / `noteCarriedLine`).
    this.carriedLines = [];
    // Threads a TO has claimed for a delivery that has not settled yet: `thread -> { turn, at }`. SYNCHRONOUS on
    // purpose. `busyFor` reads the job STORE, and `jobs.create` does not put the run there until it has awaited a
    // session read and a gateway probe, so two TOs released together - two lines of one harvest, or two stored turns
    // one boot replays in the same pass - both read "free" and both start a run. Runtime only: what survives a
    // restart is the ledger's `to` key above.
    this.toSends = new Map();
    // The ADMISSION claim on each assistant thread: `thread -> { jobId, at, origin }`, SYNCHRONOUS for the same
    // reason as `toSends` above and for the defect that made it necessary - queue row 450, where 8a6e71c4 and
    // 83ff2051 were both panel-assistant-3 turn 56, admitted 0.2 s apart, one a wake and one a held reply.
    // `assistantLive` reads the job STORE, and `jobs.create` does not put a turn there until it has awaited a
    // session read and a gateway probe, so two admissions inside that window both read "free". The claim is set
    // in `say()` before its first await, filled with the job id once the create resolves, and released when the
    // turn ENDS (`observe`) or when the create throws. Runtime only: a restart has no turn in flight in this
    // process, and the store's own liveness is the backstop for anything that outlived one.
    this.turnAdmissions = new Map();
    // The per-turn command ledger: what each of the assistant's turns wrote, and what the panel did with each
    // line. Persisted, because the turn it most needs to reconcile is the one a restart cut in half.
    this.commandAudits = [];
    // The spawn watchdog: one timer per open spawn card, and the deadline each one is counting to. A card in
    // `ask` mode changes nothing on the board — no job, no thread, no row — so nothing else in the panel can
    // notice that it is still sitting there; this is the part that looks.
    this.spawnTimers = new Map();
    this.spawnWatchMs = SPAWN_WATCH_MS;
    // Every SPAWN line a turn has written, and what became of it (`card`, `job`, `skipped`, `failed`, `lost`, or
    // null while the outcome is still owed). The panel's newer watchdog escalates from the card's own deadline
    // (spawnTimers below); the intent list is the durable record beside it.
    this.spawnIntents = [];
    // Which finished turns the board scan has already read, and the signature it read them at, so a five-second
    // pass does not re-parse every turn of the assistant's own history. Memory only: a parsing cache, not state.
    this.spawnScanned = new Map();
    // The moment this process started. The board scan never re-litigates a turn that ended before it, or a
    // panel that has been up for a week would alert about history on every restart.
    this.bootedAt = this.nowMs();
    // thread -> the terminal result already handed to the assistant. One finish is one wake, however many
    // rules notice it (see `terminalClaim`).
    this.terminalWakes = new Map();
    // The settles already taken up, by terminal key. A settled card is re-emitted several times — once as the run
    // ends, again when its tree measurement lands, again when a title arrives or the store reloads — and only the
    // first is news. In memory only: a card that settled before this process started is history, not a notice
    // (`noteSettle` refuses it), so there is nothing here worth surviving a restart.
    this.settleSeen = new Map();
    // The settles the QUEUE sweep has already answered, by `${assistant}|${job id}`. A settled card is re-emitted
    // several times (the tree measurement, a title landing, a reload), and the sweep is one wake per settle — the
    // job id is the identity the row asked to de-duplicate on. Memory only, for the same reason `settleSeen` is: a
    // finish that predates this process is history, not a sweep.
    this.queueSweepSeen = new Set();
    // The queue's clock, per assistant: the last moment a live run of that assistant's was seen, or the queue was
    // taken for a look. The idle failsafe reads it, and so does the queue's own cadence in `checkCadence` (an
    // assistant with no standing interval and a non-empty queue), which is why it is one map and not two: a queue
    // that was just swept must not be swept again by the other clock. A missing entry reads as the boot, so a
    // panel that comes up to a quiet board counts its N minutes from here rather than from the epoch. Memory only:
    // a restart is a new look at the board.
    this.queueIdleAt = new Map();
    // The idle nudge already sent, by `${assistant}|${episode}` (lib/idle-queue.js, sent through
    // `sendIdleDirective`). The watchdog's state file is the durable one-shot; this is the in-process twin that
    // refuses a replay arriving between that file's read and its write. Six hours is far past any episode a
    // watched queue produces, so an old key can never silence a real one.
    this.idleDirectives = new Map();
    // The standing wake's clock, per assistant: when that assistant's last cadence turn went out (or when it was
    // last seen live, which is the clock). Separate from `queueIdleAt` because the two answer different questions:
    // the failsafe asks "is there work left with nothing running", the cadence asks "has this job had its look".
    // Memory only, like the one above — a restart is a fresh twenty minutes.
    this.cadenceAt = new Map();
    // The sweep's own cadence, per assistant: the interval in force (starts and returns to the floor) and what the
    // queue looked like when the last sweep went out, which is how "did that sweep start work" is measured rather
    // than guessed. Both memory only for the same reason the clocks above are: a restart begins on the floor, which
    // is exactly where today's cadence begins.
    this.sweepInterval = new Map();
    this.sweepMark = new Map();
    // THE DAILY CLOCK's record, per assistant: `${assistant}|${HH:MM}` -> the LOCAL calendar day that occurrence
    // last fired. This is what makes a wake time fire once a day and not once a tick. Memory only, like the
    // clocks above and for the same reason: a restart is a fresh day's look, which is also what lets a panel
    // that comes up at 06:31 deliver the 06:30 look it missed.
    this.wakeTimesFired = new Map();
    // The failed runs the EXITED rule has already taken up, by terminal key. A card at EXITED is re-emitted as its
    // tree is measured, as a title lands and on every reload, and only the transition is news; this is the same
    // memory-only record `settleSeen` is for, kept apart because the two rules are separately tunable.
    this.exitSeen = new Set();
    // Settles whose notice is waiting for their tree to be measured, keyed by job id. `flushSettles` sends
    // everything that is ready as ONE wake, so four runs ending together is one thought rather than four.
    this.pendingSettles = new Map();
    this.settleTimer = null;
    // How many wakes each assistant has had since this process started. The queue digest is gated on this
    // (`queueSweepEveryNWakes`): 2 (the default) shows it on one wake in two, 1 on every wake, N on one wake in N.
    // A reader's own message is not a wake, so it always carries the queue — the person asking a question should not
    // have to wait for the sweep.
    this.queueWakeTicks = new Map();
    // The long tier's send record: per ASSISTANT, the sha of the charter bytes last sent in full, the MODEL that read
    // those bytes, and how many turns this session has built (`charterBriefing`). The model is what makes a switch
    // visible: a session outlives the model serving it, and the first turn on a new model must not be handed a marker
    // for text that model never read. Session-scoped on purpose - a restart is a new session, and its first turn gets
    // the whole charter again, which is what a model that just lost its context needs.
    this.charterSends = new Map();
    // Per-(assistantId, session_id) last-sent hashes and model for the dynamic turn sections (`projects`, `rules`,
    // `landing`, `notes`, `watches`) moved out of `systemBriefing()` for prompt-cache stability.
    this.dynamicSends = new Map();
    // The board tail's comparison cursor: per ASSISTANT, the last message appended to its digest transcript. Filled
    // at boot from the files (`loadDigestTails`), moved by every appended message, and DELETED by a role restart or a
    // hard restart — a new thread has no transcript above it, so its first message must carry every row's text.
    this.boardSigs = new Map();
    // The retry clock, as a field for the same reason `spawnWatchMs` is one: a test cannot wait a second.
    this.settleRetryMs = SETTLE_RETRY_MS;
    // The COMPLETE chip's asks, keyed by the card's job id: an ask the assistant has not turned on yet. It is how a
    // second press says "already queued" instead of queueing the same question twice, and it is cleared when a turn of
    // the assistant's own ends — at that point the ask has been read, and a later press is a new question.
    this.completeAsks = new Map();
    this.persistTimer = null;
    this.dirty = false;
    this.timer = null;
    // The restart keys already reported, so one restart is one wake even across a panel reload. A
    // restart the panel did not ask for (lib/jobs.js `sweepOrphanedRuns`) claims the same set.
    this.restartWakes = new Set();
    this.lastTickAt = 0;
    // The last reason the configured working directory could not be used, if it could not.
    this.cwdError = null;
    // One resume per process: a restart must not become a turn every time the watchdog runs. `resumedTurn`
    // remembers that a wake actually went out, so the panel does not call a clean restart "resumed".
    this.resumed = false;
    this.resumedTurn = null;
    this.migrated = false;
    this.load();
    // THE ARM SEED, before the roster and the queues are read (queue row 1650): an arm's assistant state comes off the
    // live store it is an arm of, so the two reads below find rows rather than a scaffold. `this.arm` is the fact the
    // row check words its refusal from; on the live board it is `{arm: false}` and nothing else happens.
    this.arm = { arm: false };
    this.seedArmState();
    // Roles and assistants before the charter: the preamble reads the role a turn belongs to, and the Role tab is
    // the only place a reader can see either. A boot that skipped them is a panel whose assistant has no job title.
    this.loadRoles();
    this.loadAssistants();
    // The retirement of a role id an old store still carries. It runs after BOTH reads because the delete refuses
    // while an assistant names the role, and the re-point is what makes that refusal pass.
    this.retireRoles();
    // The per-assistant tiers that used to be one shared field each: the standing rules copied into every other
    // assistant's record, and the pad seeded once from the text the panel kept before the split. Both passes are
    // create-only — #1's store is not written, an existing record is not re-copied, an existing notes.md is not
    // touched — so a restart changes nothing.
    this.loadAssistantRules();
    this.loadNotes();
    this.loadProfiles();
    // The queue is a NEW store for every assistant, #1 included, so it is seeded here rather than migrated: one
    // empty document per assistant, at the path the tab and the preamble both resolve from this class.
    this.loadQueues();
    // The digest transcript is read AFTER the roster: it is one file per assistant, and the cursor it fills is keyed
    // by the record's id. A boot that skipped this would hand every assistant's first turn after a panel restart a
    // message with no `previous` - every row carrying its text again - when the thread above it already has it.
    this.loadDigestTails();
    this.loadCharter();
    if (this.migrated) this.persist();
    // A card armed before this process started keeps its deadline: a restart clears every setTimeout, so each
    // open spawn card is re-armed from the record ON the card. Overdue ones fire on the next turn of the event
    // loop, which is after the composition root has finished wiring this panel.
    this.rearmSpawnWatches();
  }

  // ---- storage ------------------------------------------------------------------------------

  load() {
    // The command audit is its own file: read it before the assistant store, so a process that comes up after a
    // crash still has the intents the previous process journalled before its effect.
    this.commandAudit.load();
    // The file's shape, its caps and the v1->v2 migration live in ./assistant/store-file.js. What stays here
    // is the fields themselves: `load` applies what came back to the fields this object owns, and `persist`
    // (below) is the debounce over them. Splitting the fields from the writer is how you get two writers.
    const out = readAssistantFile(this.file, { base: this.settings });
    if (out.error) {
      this.onLog(`assistant: could not read ${this.file} (${out.error}) — starting empty`);
      return;
    }
    if (!out.found) return;
    this.settings = out.settings;
    // The keys the file itself carries: the ones a write puts back, and the ones "absent" means absent for.
    this.settingsExplicit = {
      settings: new Set(out.present?.settings || []),
      rules: new Set(out.present?.rules || []),
    };
    // Aggressive mode's record, read from the same file. It outlives the page on purpose: the next press of the
    // toggle restores from THIS, whether or not the panel restarted in between.
    this.aggressive = out.aggressive || { on: false, at: null, saved: { settings: {}, rules: {} }, incomplete: false };
    this.notes = out.notes;
    this.rules = out.rules;
    this.watches = out.watches;
    this.alerts = out.alerts;
    this.journal = out.journal;
    // Every entry gets a stable id, including the ones a file written before ids existed carried; the counter is
    // persisted so an id is never reused after an old entry ages out of the list.
    this.adoptJournalIds(out.journalSeq);
    this.harvested = out.harvested;
    this.carriedLines = out.carriedLines || [];
    this.commandAudits = out.commandAudits || [];
    // The debt a restart interrupted: a SPAWN line whose card or job never landed is still owed, and the
    // watchdog judges it against the clock it was recorded on, not against this boot.
    this.spawnIntents = out.spawnIntents || [];
    this.terminalWakes = out.terminalWakes;
    this.restartWakes = out.restartWakes;
    this.migrated = out.migrated;
    // The mode was on when the panel stopped: put the profile back over the loaded settings so every held knob
    // reads as the aggressive value again. The record is NOT re-taken — that would capture the aggressive values
    // as the reader's own — and a partly hand-edited file is repaired rather than left half-aggressive.
    if (this.aggressive.on) this.applyAggressiveProfile();
    if (this.aggressive.incomplete) {
      this.journalAdd(
        "aggressive",
        null,
        "aggressive mode is on but its saved settings were unreadable or empty — switching it off will restore defaults, not your own values",
      );
    }
  }

  persist() {
    this.dirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.writeNow();
    }, 400);
    this.persistTimer.unref?.();
  }

  writeNow() {
    if (!this.dirty) return null;
    this.dirty = false;
    // Only the knobs the file already carries, plus the ones the reader or the profile has set. A knob nobody
    // ever chose stays absent so it keeps following its default; writing every resolved value would freeze
    // today's defaults into the file and quietly defeat "an absent key falls back to its default".
    const settings = { rules: {} };
    for (const key of this.settingsExplicit.settings) settings[key] = this.settings[key];
    for (const id of this.settingsExplicit.rules) settings.rules[id] = this.settings.rules[id];
    // The whole snapshot, one writer: the file gets the fields this object holds, capped the same way they
    // were capped on the way in, and the caller only has to report a failure.
    const out = writeAssistantFile(this.file, {
      settings,
      aggressive: this.aggressiveSnapshot(),
      notes: this.notes,
      rules: this.rules,
      watches: this.watches,
      alerts: this.alerts,
      journal: this.journal,
      journalSeq: this.journalSeq,
      harvested: this.harvested,
      carriedLines: this.carriedLines,
      commandAudits: this.commandAudits,
      spawnIntents: this.spawnIntents,
      terminalWakes: this.terminalWakes,
      restartWakes: this.restartWakes,
    });
    if (out.error) this.onLog(`assistant: could not write ${this.file}: ${out.error}`);
    // The result is returned so a caller whose WRITE IS THE WHOLE POINT (the RULE harvest) can refuse loudly
    // instead of leaving a rule in memory that the file never got. Every other caller ignores it, as before.
    return out;
  }

  // ---- the charter: the long tier of its memory ------------------------------------------------

  // Read from disk rather than cached at boot, and re-read on every turn: the reader edits this file in the
  // Charter tab and may edit it on disk, so the file is the source of truth and a stale copy in memory is a
  // briefing nobody wrote. A missing file is seeded once, from what the scratchpad already holds, so a panel
  // that has been running for weeks does not start the long tier empty.
  loadCharter() {
    const out = readCharterFile(this.charterFile, {
      seed: { rules: this.rules, notes: this.notes, panelDir: path.dirname(this.file) },
    });
    if (out.error) {
      this.charter = "";
      this.onLog(`assistant: could not read ${this.charterFile} (${out.error}) — the charter is empty this turn`);
      return this.charter;
    }
    this.charter = out.text;
    if (out.seeded) {
      this.charterSeeded = true;
      this.onLog(`assistant: seeded ${this.charterFile} from ${path.basename(this.file)} (${out.chars} chars)`);
      this.journalAdd("charter", null, `seeded the charter from the scratchpad (${out.chars} chars)`);
    }
    return this.charter;
  }

  // What the page shows beside the box: the path, when it was last written, how big it is against the cap.
  // One read, so `chars` and `mtime` describe the same bytes rather than two moments.
  charterMeta() {
    const { text, ...meta } = charterMetaOf(this.charterFile, { seeded: this.charterSeeded });
    if (meta.exists) this.charter = text;
    return meta;
  }

  // WHICH ASSISTANT'S COPY THIS IS travels with the payload. The path already says it, but a caller reading only
  // `assistantId` should never have to infer the owner from a path, and a save that named an assistant has to be
  // checkable against the answer it got (row 1209).
  charterPayload() {
    const rec = this.assistantRecord(PRIMARY_ASSISTANT);
    return { ...this.charterMeta(), assistantId: rec?.id || PRIMARY_ASSISTANT, name: rec?.name || null, text: String(this.charter || "") };
  }

  // The reader's save, or a PUT. The cap and the mtime guard are enforced in ./assistant/charter-file.js, so
  // the tab, a script and any future surface all get the same refusal with the same numbers, and the two
  // codes the route maps to 409/413 travel with it.
  setCharter(text, by = "reader", { expectMtime = null } = {}) {
    this.charter = writeCharterFile(this.charterFile, text, { expectMtime });
    this.charterSeeded = false;
    this.journalAdd("charter", null, `charter saved by ${by} (${this.charter.length} chars)`);
    this.emit();
    return this.charterPayload();
  }

  // One dated entry — from a CHARTER: line, or from a standing rule changing. Over the cap the OLDEST entries
  // go first (lib/charter.js). A file whose prose alone is over the cap is left untouched and the refusal is
  // written to the journal: dropping the reader's own words is not this method's call.
  //
  // WHOSE file it lands in is `assistantId`, and it used to be missing: this wrote `this.charterFile` (Assistant
  // #1's) for every turn, so a CHARTER: line from #5 was appended to #1's charter — the file the panel shows as
  // #1's — while #5's own charter never moved. The target now resolves from the assistant that is SPEAKING (the
  // harvest's `who`). Assistant #1 keeps this class's path and cached text, byte for byte; every other
  // assistant's entry goes to the file `charterPathOf` resolves for IT. An id the roster does not hold is
  // refused rather than written to #1's file, because a typo must not become another assistant's entry.
  appendCharter(text, { by = "assistant", kind = "", assistantId = PRIMARY_ASSISTANT } = {}) {
    const rec = this.assistants.find((a) => a.id === String(assistantId || ""));
    if (!rec) {
      this.journalAdd("charter-failed", null, `no such assistant: ${assistantId}`);
      return { written: false, chars: 0 };
    }
    if (rec.id !== PRIMARY_ASSISTANT) return this.appendCharterFor(rec, text, { by, kind });
    if (!String(this.charter || "").trim()) this.loadCharter();
    const out = appendCharterEntry(this.charterFile, String(this.charter || ""), text, { by, kind });
    if (out.reason === "full") {
      this.journalAdd("charter-full", null, `entry not written (${out.chars}/${CHARTER_MAX_CHARS} chars): ${clip(text, 120)}`);
      return { written: false, chars: out.chars };
    }
    if (out.reason === "write-failed") {
      this.journalAdd("charter-failed", null, `could not write ${this.charterFile}: ${out.error}`);
      return { written: false, chars: out.chars };
    }
    this.charter = out.text;
    // Text the changelog already holds is not written twice. The append is settled as already present, not as a
    // full charter, and a collapse of existing copies (if the append found any) is written by the step above.
    if (out.duplicate) {
      this.journalAdd(
        "charter-duplicate",
        null,
        `entry already present, not appended twice${out.written ? " (existing copies collapsed)" : ""}: ${clip(text, 120)}`,
      );
      this.emit();
      return { written: false, duplicate: true, chars: out.text.length };
    }
    this.journalAdd("charter", null, `charter entry: ${clip(text, 160)}`);
    this.emit();
    return { written: true, chars: out.text.length };
  }

  // One extra assistant's entry, into that assistant's OWN file. The text is read from ITS file on every append —
  // never the class's `this.charter`, which is #1's — and a file that is missing is CREATED first: from the role
  // the assistant runs (exactly what `createAssistant` and `charterTextFor` seed it with), or, when the role is
  // gone, from the plain seed with its own rules and pad. Falling back to #1's copy is the bug this path exists
  // to close, so a missing file is never a reason to read the primary's. A refusal is journalled against the
  // assistant's thread, which is what the journal's second column means.
  appendCharterFor(rec, text, { by = "assistant", kind = "" } = {}) {
    const file = this.charterPathOf(rec);
    let before = "";
    if (existsSync(file)) {
      const read = readCharterFile(file, {});
      if (read.error) {
        this.journalAdd("charter-failed", rec.threadId, `${rec.name}: could not read ${file}: ${read.error}`);
        return { written: false, chars: 0 };
      }
      before = read.text;
    } else {
      before = String(this.charterTextFor(rec.id) || "");
      if (!existsSync(file)) {
        before = seedCharter({ rules: this.rulesFor(rec.id), notes: this.notesFor(rec.id), panelDir: path.dirname(this.file) });
        try {
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, before);
        } catch (err) {
          this.journalAdd("charter-failed", rec.threadId, `${rec.name}: could not create ${file}: ${reasonOf(err)}`);
          return { written: false, chars: 0 };
        }
        this.onLog(`assistant: created the missing ${file} from ${rec.name}'s own rules and pad before appending its entry (${before.length} chars)`);
      }
    }
    const out = appendCharterEntry(file, before, text, { by, kind });
    if (out.reason === "full") {
      this.journalAdd("charter-full", rec.threadId, `${rec.name}: entry not written (${out.chars}/${CHARTER_MAX_CHARS} chars): ${clip(text, 120)}`);
      return { written: false, chars: out.chars };
    }
    if (out.reason === "write-failed") {
      this.journalAdd("charter-failed", rec.threadId, `${rec.name}: could not write ${file}: ${out.error}`);
      return { written: false, chars: out.chars };
    }
    if (out.duplicate) {
      this.journalAdd(
        "charter-duplicate",
        rec.threadId,
        `${rec.name}: entry already present, not appended twice${out.written ? " (existing copies collapsed)" : ""}: ${clip(text, 120)}`,
      );
      this.emit();
      return { written: false, duplicate: true, chars: out.text.length };
    }
    this.journalAdd("charter", rec.threadId, `${rec.name}: charter entry: ${clip(text, 160)}`);
    this.emit();
    return { written: true, chars: out.text.length };
  }

  // What rides in the preamble. The long tier is sent WHOLE on the first turn of a session, whenever the file's bytes
  // move, every CHARTER_RESEND_EVERY turns as a safety net, and on the FIRST turn a different model runs; on every
  // other turn ONE line carries the sha and says the tier is unchanged and withheld. Before this, the whole 20 KB file
  // went out on every single turn - a turn cost ~20 KB of input to repeat text the model had already read, and the file
  // changes rarely.
  //
  // THE MODEL IS PART OF THE RECORD because the charter is memory, and a session outlives the model serving it. The sha
  // proves which bytes the session was given; without the model beside it, a switch to a new model left the first turn
  // on that model reading a marker that describes text only the previous model had ever been sent. The model recorded
  // is the one read at the last FULL send, and a marker never updates it: a marker carries no text, so it cannot be the
  // send a new model is compared against.
  //
  // The file is the source of truth (the reader edits it in the tab and may edit it on disk), so it is read once per
  // turn and the sha is taken from those same bytes: the marker can only claim "unchanged" about a file that was just
  // read. `charterSends` is keyed per assistant — one assistant's send record must never decide another's turn.
  //
  // It takes the ASSISTANT now, not the class's one charter: an assistant's charter is its own copy, and a
  // briefing built from whichever copy happened to be loaded is exactly how a second assistant is handed the first
  // one's memory. The label names the role, so a turn can tell which job it is doing.
  // The charter's TEXT, without touching the send record: `mode: "full"` is what a due turn carries, `"marker"` is
  // the one-line stand-in, and `"auto"` is neither (it is not used here). `charterBriefing` is the only caller that
  // advances the record; the Prompt tab asks this for both shapes so its two diagrams describe ONE file.
  // `model` and `wasModel` are the send record's model and the model it differed from: both are null everywhere except
  // a model-change full send, so every other line this method renders is byte-identical to what it rendered before.
  charterLines(id = PRIMARY_ASSISTANT, { mode = "full", raw = null, sha = null, model = null, wasModel = null } = {}) {
    const rec = this.assistantRecord(id);
    const role = this.roleOf(rec);
    const file = this.charterPathOf(rec).replace(/\\/g, "/");
    const label = `role ${role ? role.name : "(none)"}`;
    const body = raw === null ? String(this.charterTextFor(rec?.id) || "") : String(raw);
    const text = body.trim();
    const digest = sha || createHash("sha256").update(body).digest("hex").slice(0, 12);
    if (!text) return [`Charter (the long tier — nothing written down yet; ${label}; sha256:${digest}):`];
    if (mode === "marker") {
      // ONE line, and the SAME line on every withheld turn — no turn number in it — so two turns of one unchanged file
      // read identically and a test can compare them. `sha` claims what was last SENT, not what was last seen. The
      // model is deliberately NOT named here: a marker is only sent while the model is unchanged, and adding it would
      // change the bytes of every ordinary turn, which is the schedule this feature must leave alone.
      return [
        `Charter — the long tier is unchanged and withheld this turn (sha256:${digest}, ${text.length} chars; ${label}; ${file}). It is sent in full on the first turn of a session, whenever these bytes change, and every ${CHARTER_RESEND_EVERY} turns; the short tier above — standing rules, notes, and the queue digest on its own sweep — is never withheld by it.`,
      ];
    }
    // WHY this turn is a full send, when the reason is a model switch: an ordinary 20-turn re-send and a re-send
    // forced by a new model are different events, and a turn that cannot tell them apart cannot say why it was handed
    // text it may already have read. Both names are printed so a reader can check the switch against the record.
    const switched = wasModel ? `Charter - the model changed from ${wasModel} to ${model}, so the long tier is sent in full this turn` : "";
    // The model-change head is the ONLY line this feature adds: the body below is the same array the ordinary full send
    // returns, so the text and the clip note keep the bytes they have always had.
    if (wasModel) {
      const lines = this.charterLines(id, { mode: "full", raw, sha });
      const head = text.length <= CHARTER_MAX_CHARS
        ? `${switched} (${label}; ${file}; sha256:${digest}):`
        : `${switched}, clipped here at ${CHARTER_MAX_CHARS} of ${text.length} chars (${label}; ${file}; sha256:${digest}):`;
      return [head, ...lines.slice(1)];
    }
    if (text.length <= CHARTER_MAX_CHARS) return [`Charter — the long tier, read in full this turn (${label}; ${file}; sha256:${digest}):`, text];
    return [
      `Charter — sent in full this turn, clipped here at ${CHARTER_MAX_CHARS} of ${text.length} chars (${label}; ${file}; sha256:${digest}):`,
      `${text.slice(0, CHARTER_MAX_CHARS - 200)}…`,
      "[clipped: the file is over the cap — prune the oldest changelog entries]",
    ];
  }

  // Which model the NEXT turn of this assistant will be served by, as that turn's own create resolves it:
  // lib/assistant/briefing.js `say` passes `s.model` (this assistant's settings) and `jobs.create` applies the thread's
  // own preference when that is empty (`opts.model || modelFor(thread) || null`), then the gateway's default. An empty
  // or unset value is the literal `(gateway default)`, so a switch to or from the default is a change like any other.
  charterModelFor(rec) {
    const configured = String(this.settingsFor(rec?.id)?.model || "").trim();
    if (configured) return configured;
    const thread = rec?.threadId || null;
    const fromThread = thread && typeof this.jobs?.modelFor === "function" ? String(this.jobs.modelFor(thread) || "").trim() : "";
    return fromThread || CHARTER_MODEL_DEFAULT;
  }

  charterBriefing(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    const raw = String(this.charterTextFor(rec?.id) || "");
    const text = raw.trim();
    // The RAW bytes are what the marker tracks, not the trimmed text: a file that only gained a trailing newline is
    // still a changed file, and this is the one value a reader can reproduce with `sha256sum` on the same path.
    const sha = createHash("sha256").update(raw).digest("hex").slice(0, 12);
    const key = String(rec?.id || id || PRIMARY_ASSISTANT);
    // The model this turn runs on, read BEFORE the turn is counted: the record's question is "did the model that is
    // about to read this turn see the text last time", and the answer is the model at the last FULL send.
    const model = this.charterModelFor(rec);
    const sent = this.charterSends.get(key) || { sha: null, turn: 0, model: null };
    const turn = sent.turn + 1;
    sent.turn = turn;
    this.charterSends.set(key, sent);
    // Turn 1 has no earlier send to differ from (it is full anyway), and a record written before this field existed
    // has nothing to compare: only a recorded model can be CHANGED. A marker never records one, so the comparison is
    // always against the model that actually read the text.
    const wasModel = sent.model;
    const modelChanged = turn > 1 && typeof wasModel === "string" && wasModel !== model;
    if (!text) {
      sent.sha = sha;
      sent.model = model;
      return this.charterLines(id, { mode: "full", raw, sha });
    }
    const due = turn === 1 || sent.sha !== sha || modelChanged || turn % CHARTER_RESEND_EVERY === 0;
    if (due) {
      sent.sha = sha;
      sent.model = model;
    }
    // `sent.turn` is left as the turn count; `sha` and `model` are not touched on a marker, because the marker claims
    // what was last SENT, not what was last seen.
    return this.charterLines(id, { mode: due ? "full" : "marker", raw, sha, model, wasModel: modelChanged ? wasModel : null });
  }

  // ---- roles and assistants: a charter with a name, and the thread that runs it ------------------

  // Read the role library. A missing file is seeded once with every built-in role (lib/roles.js owns the seeds, and
  // `data/roles/*.md` are the charters); a library written before a built-in existed gets it APPENDED by id; and a
  // library written under a RETIRED id has that record renamed in place on the way in. All three are idempotent, so
  // a second boot adds and renames nothing and a reader's edit under an existing id is never regenerated. A library
  // that cannot be read is reported and left empty rather than failing the boot.
  loadRoles() {
    const out = readRolesFile(this.rolesFile, { at: new Date() });
    if (out.error) this.onLog(`assistant: could not read ${this.rolesFile} (${out.error}) — no roles this turn`);
    this.roles = out.roles;
    const added = Array.isArray(out.added) ? out.added : [];
    const renamed = Array.isArray(out.renamed) ? out.renamed : [];
    // Every retired id this boot has to deal with: the ones RENAMED in place (the assistants naming them still have to
    // be re-pointed) and the ones still in the list, which is a store carrying TWO records for one job. Both are
    // handled by `retireRoles` after the roster has been read — never before, because a role delete refuses while an
    // assistant names the role, and the re-point is what turns that refusal into a delete.
    this.retiredRoleIds = [...new Set([...renamed.map((mv) => mv.from), ...(Array.isArray(out.retired) ? out.retired : [])])];
    if (out.seeded) {
      this.rolesSeeded = true;
      this.onLog(`assistant: seeded ${this.rolesFile} with ${this.roles.length} roles (${this.roles.map((r) => `"${r.name}" ${r.charter.length} chars`).join(", ")})`);
      this.journalAdd("role", null, `seeded the role library with ${this.roles.map((r) => `"${r.name}"`).join(" and ")} from data/roles/`);
    } else if (added.length) {
      this.onLog(`assistant: ${this.rolesFile} predates ${added.map((r) => `"${r.name}"`).join(", ")} — registered the built-in role${added.length === 1 ? "" : "s"} without touching the others`);
      this.journalAdd("role", null, `registered the built-in role${added.length === 1 ? "" : "s"} ${added.map((r) => `"${r.name}" (${r.id})`).join(", ")} in ${this.rolesFile.replace(/\\/g, "/")}`);
    }
    for (const mv of renamed) {
      const role = findRole(this.roles, mv.to);
      this.onLog(`assistant: role "${role?.name || mv.to}" moved from the retired id ${mv.from} to ${mv.to} (its charter is untouched, ${role?.charter.length ?? 0} chars)`);
      this.journalAdd("role", null, `the ${role?.name || mv.to} role was renamed in place from ${mv.from} to ${mv.to} — the same name, remit, prompt and charter bytes`);
    }
    return this.roles;
  }

  // Read the assistant records. The first one is seeded here and only ever named by this file: its settings,
  // rules, scratchpad and charter stay in assistant.json and assistant-charter.md, where they already were.
  loadAssistants() {
    const out = readAssistantsFile(this.assistantsFile, { at: new Date() });
    if (out.error) this.onLog(`assistant: could not read ${this.assistantsFile} (${out.error}) — only Assistant #1 this turn`);
    this.assistants = out.assistants;
    if (out.seeded) {
      this.assistantsSeeded = true;
      this.onLog(`assistant: seeded ${this.assistantsFile} with Assistant #1 (thread ${PRIMARY_THREAD})`);
    }
    return this.assistants;
  }

  /**
   * The retirement pass, run once at boot AFTER both stores are read: re-point every assistant off a retired role id,
   * then delete the retired record — and the delete's own refusal is the guard that keeps the order honest.
   *
   * A record still naming the role is refused by `deleteRole` (`role-in-use`), so a roster write that failed, or a
   * hand-edited file that grew a fourth assistant overnight, leaves the role in the library with a log line rather
   * than an assistant whose `roleOf` resolves nothing. The run is idempotent: a store already upgraded has no
   * retired id, so nothing is re-pointed, nothing is deleted and nothing is written.
   * @returns {{repointed: object[], deleted: object[], refused: object[]}} what moved, what went, and what the
   *   delete refused (with the assistants that still named it).
   */
  retireRoles() {
    const retired = Array.isArray(this.retiredRoleIds) ? this.retiredRoleIds : [];
    if (!retired.length) return { repointed: [], deleted: [], refused: [] };
    const map = {};
    for (const id of retired) if (RETIRED_ROLE_IDS[id]) map[id] = RETIRED_ROLE_IDS[id];
    let repointed = [];
    try {
      repointed = repointRetiredRoles(this.assistantsFile, this.assistants, map);
    } catch (e) {
      // The roster could not be written. The delete below then refuses by name (the records still hold the retired
      // id), which is the safe end state: a role kept in the library, an assistant still resolving it, one log line.
      this.onLog(`assistant: could not re-point the roster off the retired role id${retired.length === 1 ? "" : "s"} ${retired.join(", ")} — ${String((e && e.message) || e)}`);
    }
    for (const mv of repointed) {
      const rec = findAssistant(this.assistants, mv.id);
      this.onLog(`assistant: ${rec?.name || mv.id} now runs ${mv.to} (re-pointed from the retired role id ${mv.from})`);
      this.journalAdd("role", rec?.threadId || null, `${rec?.name || mv.id} was re-pointed from the retired role id ${mv.from} to ${mv.to}; its own copy of the charter is untouched`);
    }
    const deleted = [];
    const refused = [];
    for (const id of retired) {
      // The roster is read AFTER the re-point on purpose: the guard has to judge the file as it now stands.
      const holders = assistantsRunning(this.assistants, id);
      try {
        const out = deleteRoleFrom(this.rolesFile, this.roles, id, { heldBy: holders });
        deleted.push(out.deleted);
        this.onLog(`assistant: deleted the retired role "${out.deleted.name}" (${out.deleted.id}) from ${this.rolesFile} — no assistant names it`);
        this.journalAdd("role", null, `deleted the retired ${out.deleted.name} role (${out.deleted.id}) — ${this.roles.length} role${this.roles.length === 1 ? "" : "s"} left in the library`);
      } catch (e) {
        if (e && e.code === "role-unknown") continue; // nothing left to delete: the rename already took it
        refused.push({ id, code: (e && e.code) || "error", heldBy: (e && e.heldBy) || holders, error: String((e && e.message) || e) });
        this.onLog(`assistant: kept the retired role ${id} — ${String((e && e.message) || e)}`);
      }
    }
    if (repointed.length || deleted.length) this.emit();
    return { repointed, deleted, refused };
  }

  // ---- the shared tiers, copied once into each other assistant -----------------------------------
  //
  // Before the split the standing rules and the scratchpad were ONE field each, and every turn read that one
  // value. The records a panel already holds therefore start with no rules and no pad file of their own; these
  // two passes give each of them a COPY of what the panel had, exactly once. Neither touches Assistant #1's
  // store: its rules stay the `rules` array in assistant.json and its pad stays the `notes` string.

  /** Copy Assistant #1's standing rules onto ONE record. Idempotent: a record already stamped is left alone. */
  seedRulesFor(rec) {
    return seedRulesForRecord(this, rec);
  }

  /** Every other assistant's rule set, one boot pass. A record already stamped keeps whatever it has now. */
  loadAssistantRules() {
    return seedEveryAssistantRules(this);
  }

  /**
   * Every other assistant's pad, one boot pass, seeded from the CURRENT shared text. `seedNotesFile` creates a
   * missing file and leaves an existing one byte-identical, so this is idempotent and a pad the reader emptied
   * stays empty. Assistant #1 has no file: its pad is the `notes` string loaded from assistant.json.
   */
  loadNotes() {
    for (const rec of this.assistants) {
      if (rec.id === PRIMARY_ASSISTANT) continue;
      const file = this.notesPathOf(rec);
      if (!file) continue;
      const out = seedNotesFile(file, this.notes);
      if (out.error) this.onLog(`assistant: could not seed ${rec.name}'s pad at ${file} (${out.error})`);
      else if (out.seeded) this.onLog(`assistant: seeded ${rec.name}'s pad from Assistant #1's notes (${out.chars} chars, once)`);
    }
    return this.assistants;
  }

  /** One assistant's standing rules. #1 answers the store's own array; an extra one answers its record's copy. */
  rulesFor(id = PRIMARY_ASSISTANT) {
    return rulesOfAssistant(this, id);
  }

  rolesList() {
    return rolesMetaOf(this.roles);
  }

  // ---- one assistant's own settings: its file, its knobs ----------------------------------------
  //
  // Assistant #1's knobs are `this.settings` and live in assistant.json, exactly as they did before a second
  // assistant existed; nothing here moves them. Every OTHER assistant owns a file beside its charter
  // (`state/assistants/assistant-N/settings.json`), and every read of "what are THIS assistant's settings" goes
  // through `settingsFor`, so a turn, a card and the page cannot disagree about which assistant they describe.
  // #1 may carry that file too, but only for the fields assistant.json has never held — its default role prompt
  // and its escalation list — so its own store stays byte-identical until the reader uses the new fields.
  loadProfiles() {
    // THE RETIRED FRAME, read once, here: `dock` was one assistant's own field until the pane became the panel's
    // single choice, so a file written by the older build may still carry it. Nothing in a turn reads it, the
    // profiles no longer keep it, and this map is what the page's one-time migration reads before the General
    // route writes the panel key. `retireDockField` empties it and takes the key out of every file.
    this.dockLegacy = {};
    for (const rec of this.assistants) {
      this.readProfile(rec);
      const dock = readLegacyDock(this.profilePathOf(rec));
      if (dock) this.dockLegacy[rec.id] = dock;
    }
    return this.profiles;
  }

  /** Where one assistant's settings file lives: beside its charter, resolved from the state directory every read. */
  profilePathOf(record) {
    const rec = record || this.assistantRecord();
    if (!rec) return null;
    return path.join(path.dirname(this.charterFile), profileRelFor(rec.id));
  }

  // ---- one assistant's scratchpad -------------------------------------------------------------
  //
  // The notes are the short tier: the lines a turn is told on EVERY wake, so they are the part of an assistant's
  // memory most worth keeping apart. Assistant #1's is the `notes` string in assistant.json — the field it has
  // always had, unmigrated, exactly as its settings stay there — and every other assistant owns
  // `state/assistants/<id>/notes.md` beside its charter. The file, its cap and its writer live in
  // ./assistant/notes-file.js; this class owns WHICH assistant a read or a write is for, and nothing else.

  /**
   * Where one assistant's pad lives. Assistant #1 has no file of its own — its notes are a field in its store — so
   * it answers null, and every caller reads that as "use `this.notes`".
   */
  notesPathOf(record) {
    const rec = record || this.assistantRecord();
    if (!rec || rec.id === PRIMARY_ASSISTANT) return null;
    return path.join(path.dirname(this.charterFile), notesRelFor(rec.id));
  }

  /**
   * The pad text ONE assistant's turn reads. #1 answers the store's string; an extra assistant reads its own file,
   * which was seeded once from that string when the split landed and is its own from then on.
   */
  notesFor(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec || rec.id === PRIMARY_ASSISTANT) return this.notes;
    const file = this.notesPathOf(rec);
    const out = readNotesFile(file);
    if (out.error) this.onLog(`assistant: could not read ${file} (${out.error}) — ${rec.name}'s pad is empty this turn`);
    return out.text;
  }

  /**
   * The Pad tab's one read: the text, the file it came from, and whether that file exists. #1 answers the store's
   * own path with `file: false`, because its notes are a field in assistant.json rather than a file beside it —
   * the pane says where the text is kept, and saying "notes.md" about a field that is not in one would be a lie.
   */
  notesPayloadFor(id = PRIMARY_ASSISTANT) {
    // Resolve only a real id: `assistantRecord` falls back to Assistant #1 for a name it does not hold, and a stale
    // tab asking for `assistant-9` must get "no such assistant", never #1's pad under someone else's name.
    const wanted = String(id ?? "").trim();
    const rec = wanted ? this.assistants.find((a) => a.id === wanted) : this.assistantRecord(PRIMARY_ASSISTANT);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const slash = (p) => String(p || "").replace(/\\/g, "/");
    if (rec.id === PRIMARY_ASSISTANT) {
      return {
        assistantId: rec.id,
        name: rec.name,
        notes: this.notes,
        path: slash(this.file),
        file: false,
        exists: true,
        chars: this.notes.length,
        cap: NOTES_CAP,
        // The per-note cap and every line's own length: the Pad tab draws the number BESIDE each note instead of
        // only the pad's total, from the same helper and the same constant that clipped the line.
        noteCap: NOTE_LINE_CAP,
        lines: noteLines(this.notes),
        error: null,
      };
    }
    const file = this.notesPathOf(rec);
    const out = readNotesFile(file);
    return {
      assistantId: rec.id,
      name: rec.name,
      notes: out.text,
      path: slash(file),
      file: true,
      exists: out.exists,
      chars: out.chars,
      cap: NOTES_CAP,
      noteCap: NOTE_LINE_CAP,
      lines: noteLines(out.text),
      error: out.error,
    };
  }

  /**
   * One NOTE line, into the pad of the assistant whose turn wrote it. #1 appends to the store's string exactly as it
   * always has (same cap, same tail); an extra assistant reads its own file, appends and writes it back. This is the
   * harvest's half of the split: a NOTE in #3's turn lands in #3's pad alone.
   *
   * The LINE is clipped to `NOTE_LINE_CAP` first, at a word boundary with a marker, so one long note cannot take the
   * room of two or three notes and evict the fact before it. A line that had to be cut carries `journalId` in its
   * marker (`... [cut - full note j42]`), naming the entry that holds the text it could not keep. The FULL text is
   * returned as `full` in every path: the NOTE action journals it, which is what keeps a clipped pad line from
   * losing what the turn actually wrote.
   * @returns {{ full: string, clipped: boolean, text: string, locator: string }} `text` is the pad after the append.
   */
  appendNote(id, note, { journalId = "" } = {}) {
    // A pad has exactly ONE owner, so an id the roster does not hold is refused rather than resolved to #1 the way
    // `assistantRecord`'s fallback would: a typo in a spawn stamp must not write one assistant's NOTE into another
    // assistant's memory, and a pad write that guessed its owner would be worse than a journalled refusal.
    const wanted = String(id ?? "").trim();
    const rec = wanted ? this.assistants.find((a) => a.id === wanted) : this.assistantRecord(PRIMARY_ASSISTANT);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id} — the note was not written`), { code: "assistant-unknown" });
    const full = String(note ?? "").trim();
    // A line that fits keeps the whole 198-character room; only a line that must be CUT spends the characters its
    // journal locator needs, so a fitting note never loses text to an id it does not name.
    const plain = clipNoteLine(full);
    const cut = plain.clipped ? clipNoteLine(full, NOTE_LINE_CAP, journalId) : plain;
    if (rec.id === PRIMARY_ASSISTANT) {
      // #1's pad is the store's string, capped at what a turn reads: the OLDEST lines go, never the newest. A line
      // stored before the write rule is fitted here (whole words, with `NOTE_CLIP_MARK`) so a pre-fix clip is marked
      // rather than passed off as what the reader wrote.
      this.notes = fitNotesText(`${clipStoredLines(this.notes)}${this.notes ? "\n" : ""}${NOTE_BULLET}${cut.text}`);
      return { full, clipped: cut.clipped, text: this.notes, locator: cut.clipped ? journalId : "" };
    }
    const file = this.notesPathOf(rec);
    const out = appendNoteLine(file, note, { journalId });
    if (out.error || !out.appended) throw new Error(`could not write ${file}: ${out.error || "the line did not land"}`);
    return { full: out.full ?? full, clipped: Boolean(out.clipped), text: out.text, locator: out.locator || "" };
  }

  readProfile(record) {
    const rec = record || this.assistantRecord();
    if (!rec) return { ...EMPTY_PROFILE };
    const file = this.profilePathOf(rec);
    const out = readProfileFile(file);
    if (out.error) {
      this.profileErrors.set(rec.id, out.error);
      this.onLog(`assistant: could not read ${file} (${out.error}) — ${rec.name} keeps the panel's defaults`);
    } else {
      this.profileErrors.delete(rec.id);
    }
    this.profiles.set(rec.id, out.profile);
    return out.profile;
  }

  /**
   * One assistant's profile, cached. The file is the authority and is re-read on every boot; a hand edit therefore
   * lands on a restart, the way assistant.json's own edits do, rather than being half-read by two panes at once.
   */
  profileOf(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) return { ...EMPTY_PROFILE };
    if (!this.profiles.has(rec.id)) this.readProfile(rec);
    return this.profiles.get(rec.id) || { ...EMPTY_PROFILE };
  }

  /** The file path the page shows beside the prompt. */
  profileMetaOf(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) return null;
    const file = this.profilePathOf(rec);
    const profile = this.profileOf(rec.id);
    return {
      path: String(file).replace(/\\/g, "/"),
      exists: existsSync(file),
      error: this.profileErrors.get(rec.id) || null,
      promptChars: String(profile.prompt || "").length,
      promptCap: PROMPT_CAP,
      // Who wrote the prompt riding this assistant's turns: the reader's own, or a consolidation's. The tab says
      // so beside the size, because "prompt" alone cannot tell a saved contract from a summary a pass produced.
      promptBy: profile.promptBy || null,
      promptAt: profile.promptAt || null,
      promptFrom: Array.isArray(profile.promptFrom) ? profile.promptFrom.slice() : [],
      // The standing wake this assistant was given, in minutes (0 = none). It is in the ROLE tab's read because
      // it is a property of the job the role describes, even though the sentry is what reads it.
      wakeEveryMinutes: pickWakeEvery(profile.wakeEveryMinutes),
    };
  }

  /**
   * The row a SPAWN names, as a CHECK rather than a sentence: the same object `taskRowCheck` answers with, so a
   * caller that has to raise a card can quote the reason and the remedy separately. `spawnTaskRefusal` is this
   * function read as one sentence, which is what the cut throws.
   * @returns {{check:string, code:string, reason:string, remedy:string, allowed?:boolean}|null}
   */
  spawnTaskCheck(who, taskId, { tree = null, deadRunIds = null, deferSameTree = false, rowToken = false, rowAssistant = null } = {}) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return null;
    // AN EXACT RECORD, never `assistantRecord(who)`: that one falls back to Assistant #1, so a line stamped with an id
    // this panel does not have would read Assistant #1's queue and could link #1's row of the same number. An id that
    // cannot be scoped is refused by name instead (see `rowScope` in lib/turnover-ask.js for the sibling read).
    const rec = this.assistantRef(who);
    if (!rec) {
      return {
        check: CHECK_ROW,
        code: "assistant-unknown",
        reason: `task #${id} cannot be linked: this panel has no assistant ${who}`,
        remedy: `name an assistant the panel has, or leave the assistant out to link ${PRIMARY_ASSISTANT}'s row`,
      };
    }
    return this.taskRowCheck(rec, id, { tree, deadRunIds, deferSameTree, rowToken, rowAssistant });
  }

  /**
   * The row a SPAWN names, checked before anything is cut. A task id means a row in the queue of the assistant
   * carrying the line out — ids are per file, so "#4" in Assistant #2's queue is not Assistant #1's #4 — and the
   * refusals are said in the line's own terms: no such row, a row that already finished, a row that belongs to
   * another assistant. A PARKED row is refused too: the park is a hold somebody put there, and a SPAWN is not the
   * thing that releases it. Every message names the id, because the line's author is the one who has to fix it.
   * @returns {string|null} the reason to refuse with, or null when the row can be linked
   */
  spawnTaskRefusal(who, taskId, opts = {}) {
    const check = this.spawnTaskCheck(who, taskId, opts);
    // A recorded overlap exception is a NOTE, not a refusal: the row was explicitly allowed to share the file, and the
    // cut carries on. The note is journalled by `startSpawn` so the waiver leaves a trace at the cut as well as in the
    // pre-flight answer and the digest.
    return check && check.allowed !== true ? sentenceOf(check) : null;
  }

  // ---- a refused SPAWN is a CARD, not an absence --------------------------------------------------------------
  //
  // A SPAWN line the panel refuses used to leave one journal entry in a 300-entry ring. The row stayed queued, no
  // thread appeared and no card existed, so the reader's only evidence was an absence they had to notice - and on
  // 2026-11-28 two long SPAWNs were refused into that hole and read as lines that never happened (queue row 401's
  // report, docs/reports/spawn-line-record-and-tree-fitness-2026-11-28.html §2.1). The journal line is still written;
  // this is the card that makes the refusal visible where the reader already looks.
  //
  // ONE card per row or tree, rewritten in place: a boot that re-reads the turn, a second SPAWN for the same row and a
  // fresh reason for the same tree are the same trouble, not four cards. The card carries the reason AND the remedy
  // as its own labelled evidence, because a red card that only says "refused" is another absence.
  spawnRefusalKey({ taskId = null, target = "" } = {}) {
    const id = Number(taskId);
    if (Number.isFinite(id) && id > 0) return `spawn-refused|task-${id}`;
    const where = normPath(String(target || ""));
    return `spawn-refused|${where || "no-target"}`;
  }

  /**
   * THE REPAIR TURN AT THE REFUSAL (queue row 1085). A SPAWN, SPAWN IN or QUEUE line the panel refused wakes its
   * author ONCE - with the refused line, the remedy sentence and the row id - so the correction lands in the same
   * minute instead of surfacing in the next digest hours later, and the same wrong shape does not come back a day
   * after that.
   *
   * ONCE, BY TURN. The key is the turn, the verb and the line's own bytes, and the fact is also stamped on the
   * line's command audit entry (`remedyWokeAt`), so a re-harvest of the same stored turn, a boot that re-reads it,
   * and a second raise for the same refusal are one wake and not three.
   *
   * NEVER FOR AN UNVERIFIED LINE. Nothing is known about a line whose read failed, so there is nothing to repair:
   * this door is called only from a refusal, and `reconcileGuarded` has no path to it.
   */
  wakeRefusedCommand({ verb = "", rawLine = "", reason = "", remedy = "", turnId = null, who = null, rowId = null } = {}) {
    const kind = String(verb || "").trim().toLowerCase();
    if (!["spawn", "spawnin", "queue"].includes(kind)) return null;
    const raw = String(rawLine || "").trim();
    if (!raw) return null;
    const turn = String(turnId || "").trim();
    const key = `${turn}|${kind}|${raw}`;
    if (!(this.refusalWakes instanceof Set)) this.refusalWakes = new Set();
    if (this.refusalWakes.has(key)) return null;
    // The durable half of the same fact: the line's own audit entry, when this panel keeps one.
    const entry =
      turn && this.commandAudit && typeof this.commandAudit.forTurn === "function"
        ? this.commandAudit.forTurn(turn).filter((e) => String(e.raw || "").trim() === raw).slice(-1)[0] || null
        : null;
    if (entry && (entry.remedyWokeAt || entry.droppedWokeAt)) return null;
    this.refusalWakes.add(key);
    if (this.refusalWakes.size > 500) this.refusalWakes = new Set([...this.refusalWakes].slice(-500));
    if (entry) {
      try {
        this.commandAudit.mark(entry.id, { remedyWokeAt: this.atIso() });
      } catch {
        /* the wake is the repair; a stamp that will not write must not swallow it */
      }
    }
    const label = kind === "queue" ? "QUEUE" : kind === "spawnin" ? "SPAWN IN" : "SPAWN";
    const row = Number(rowId) > 0 ? `row #${Number(rowId)}` : "";
    const say = [
      `your ${label} line was refused, so nothing was carried out: "${clip(raw, 400)}"`,
      `why: ${clip(reason || "the panel refused the line", 300)}`,
      String(remedy || "").trim() ? `the fix: ${clip(remedy, 400)}` : "",
      row ? `the line answers ${row}.` : "",
      `Write the corrected line in your next reply${row ? ` for ${row}` : ""}, and do not tell the reader this one happened.`,
    ]
      .filter(Boolean)
      .join("\n");
    const sent = this.wake(`[${REFUSED_COMMAND_RULE}] turn ${turn || "unknown"}: ${say}`, entry?.id || null, REFUSED_COMMAND_RULE, {
      assistantId: who || PRIMARY_ASSISTANT,
      exact: true,
    });
    if (sent && sent.queued) {
      this.journalAdd(
        "command-refused-wake",
        this.threadOf(String(who || PRIMARY_ASSISTANT)),
        `turn ${turn || "unknown"}: the refused ${label} line woke its author with the remedy${row ? ` and ${row}` : ""} - ${clip(raw, 140)}`,
      );
    }
    return sent;
  }

  /**
   * THE WAKE FOR A SPAWN LINE THAT BECAME NOTHING (queue row 1100): an unparsed SPAWN-family line, or a line that
   * parsed and whose row-linked start was not applied. The refusal wake above speaks for a REFUSED line, and it
   * cannot speak for either of these: nothing was refused because nothing was read, or because the start simply did
   * not happen. So the author was told by nobody - measured on the live panel on 2026-12-14, where the journal read
   * "1 parsed, 0 unparsed" and no job existed for the tree, and the reader asking why had no answer.
   *
   * ONCE, BY TURN AND LINE, twice over: `droppedSpawnWakes` answers a second call in this process (a re-read of the
   * turn, or the same line reached from two moments), and `droppedWokeAt` on the line's command audit entry answers
   * a boot that reads the same stored turn again. The refusal door checks that same stamp, so the two paths are one
   * wake when both see one line.
   *
   * The sentence is lib/spawn-dropped.js's (`spawnDroppedText`), and the reason is the caller's - the parser's own
   * for an unparsed line (`readSpawnLine`), the store's own for a start that did not happen. This door composes
   * neither from scratch, so a reason cannot drift from the reader that produced it.
   *
   * @returns {object|null} what `wake()` answered, or null when this line has already woken its author
   */
  wakeDroppedSpawn({ rawLine = "", reason = "", remedy = "", rowId = null, turnId = null, who = null, form = "SPAWN", code = "spawn-unparsed", auditId = null, readback = null } = {}) {
    const raw = String(rawLine || "").trim();
    if (!raw) return null;
    // A CLOSED ROW IS NEVER TOLD TO WRITE THE LINE AGAIN (queue row 1369). Every road into this door ends in "write the
    // corrected line in your next reply", so the row's own state is read HERE, before the sentence is composed: a row
    // that reads done owes nothing, and the wake is not issued at all. This is the guard's structural half - not a
    // wording change a caller could bypass - and it is why a false drop alarm can never put a second worker on merged
    // work. The row is read from the store the panel writes when it closes one (`taskRowOf`), and a row that cannot be
    // read leaves the door exactly as it was.
    const rowNumber = Number(rowId);
    const rowRec = Number.isFinite(rowNumber) && rowNumber > 0 && typeof this.taskRowOf === "function" ? this.taskRowOf(who || PRIMARY_ASSISTANT, rowNumber) : null;
    if (rowIsClosed(rowRec)) {
      this.journalAdd(
        "spawn-dropped-settled",
        this.threadOf(String(who || PRIMARY_ASSISTANT)),
        `turn ${String(turnId || "unknown").trim() || "unknown"}: a ${String(form || "SPAWN").toUpperCase()} line naming row #${rowNumber} was judged ${String(code || "dropped")}, but the row reads done - nothing is owed to it, so the author was not woken (${clip(raw, 120)})`,
      );
      return null;
    }
    const turn = String(turnId || "").trim();
    const key = `${turn}|${raw}`;
    if (!(this.droppedSpawnWakes instanceof Set)) this.droppedSpawnWakes = new Set();
    if (this.droppedSpawnWakes.has(key)) return null;
    // The durable half: the line's own audit entry, by the id the caller found or by the bytes of the line. An entry
    // a refusal already woke for is this same line already heard, so it stands down here.
    const store = this.commandAudit;
    const byTurn = turn && store && typeof store.forTurn === "function" ? store.forTurn(turn) : [];
    const entry =
      (auditId && store && typeof store.byId === "function" ? store.byId(String(auditId)) : null) ||
      byTurn.filter((e) => String(e.raw || "").trim() === raw).slice(-1)[0] ||
      null;
    if (entry && (entry.droppedWokeAt || entry.remedyWokeAt)) return null;
    this.droppedSpawnWakes.add(key);
    if (this.droppedSpawnWakes.size > 500) this.droppedSpawnWakes = new Set([...this.droppedSpawnWakes].slice(-500));
    if (entry && typeof store.mark === "function") {
      try {
        store.mark(entry.id, { droppedWokeAt: this.atIso() });
      } catch {
        /* the wake is the repair; a stamp that will not write must not swallow it */
      }
    }
    const sent = this.wake(`[${SPAWN_DROPPED_RULE}] ${spawnDroppedText({ turnId: turn, line: raw, reason, remedy, rowId, form, readback })}`, entry?.id || null, SPAWN_DROPPED_RULE, {
      assistantId: who || PRIMARY_ASSISTANT,
      exact: true,
    });
    if (sent && sent.queued) {
      this.journalAdd(
        "spawn-dropped-wake",
        this.threadOf(String(who || PRIMARY_ASSISTANT)),
        `turn ${turn || "unknown"}: the ${String(form || "SPAWN").toUpperCase()} line the panel could not carry out woke its author with the reason and ${Number(rowId) > 0 ? `row #${Number(rowId)}` : "no row"} (${code}) - ${clip(raw, 140)}`,
      );
    }
    return sent;
  }

  async raiseSpawnRefusalCard({ what = "", target = "", taskId = null, reason = "", remedy = "", code = "refused", line = "", rawLine = "", thread = null, turnId = null, who = PRIMARY_ASSISTANT } = {}) {
    const why = String(reason || "").trim() || "the panel refused the SPAWN line";
    let fix = String(remedy || "").trim();
    // THE REMEDY IS THE LINE, REWRITTEN (queue row 1051). When the author's own bytes are known, the refusal record
    // is built from the same stores the cut reads and its rewritten line replaces a sentence the author would have
    // to compose again. A STATE refusal (a cap, a live run, a landed container) has no line to write, and the cut's
    // own remedy sentence stands - inventing one there would promise a cut that refuses again.
    let record = null;
    if (rawLine && typeof this.spawnRefusalRecord === "function") {
      try {
        record = await this.spawnRefusalRecord({ rawLine, refusal: { code, reason: why, remedy: fix }, who, turnId });
      } catch {
        record = null; // the card is the refusal's record; a remedy that could not be built is said as the cut said it
      }
    }
    if (record) fix = spawnRemedySentence(record, { reason: why, remedy: fix });
    // THE REPAIR TURN (queue row 1085): the author hears the refusal in its own turn, with the line to write
    // instead, instead of meeting it in a digest hours later. Deduped by turn and line inside the door, so a
    // re-harvest of the same turn, or a second raise for the same refusal, is still one wake.
    this.wakeRefusedCommand({
      verb: String(what || "").trimStart().startsWith("SPAWN IN") ? "spawnIn" : "spawn",
      rawLine,
      reason: why,
      remedy: fix,
      turnId,
      who,
      rowId: taskId,
    });
    const key = this.spawnRefusalKey({ taskId, target });
    const row = Number(taskId) > 0 ? `#${Number(taskId)}` : null;
    const title = `SPAWN refused: ${clip(what || row || target || "the line", 100)}`;
    const detail = `${why}${fix ? ` - the fix: ${fix}` : " - the panel has no remedy for this one, so a hand has to settle it"}`;
    const evidence = [
      { label: "reason", value: clip(why, 220) },
      ...(fix ? [{ label: "remedy", value: clip(fix, 220) }] : []),
      ...(row ? [{ label: "row", value: row }] : []),
      ...(line ? [{ label: "line", value: clip(line, 180) }] : []),
      { label: "what happened", value: "nothing was cut: no tree, no job and no thread exist for this line" },
    ];
    let card = this.alerts.find((a) => a.key === key && a.status === "open") || null;
    const created = !card;
    if (!card) {
      card = { id: randomUUID().slice(0, 8), key, rule: "spawn-refused", severity: "bad", thread: null, turnId: null, title, detail, evidence, at: this.atIso(), status: "open", level: "alert" };
      this.alerts.push(card);
      if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    } else {
      card.title = title;
      card.detail = detail;
      card.evidence = evidence;
      card.at = this.atIso();
    }
    // The card's OWN fields, kept current on every raise; the record the page reads is the alert above.
    card.severity = "bad";
    card.code = String(code || "refused");
    card.taskId = row ? Number(taskId) : null;
    card.assistantId = String(who || PRIMARY_ASSISTANT);
    if (turnId) card.turnId = turnId;
    if (thread) card.thread = thread;
    // One journal line for the card's CREATION: a rewrite is the same trouble with a newer sentence, and a boot
    // re-reading a turn must not stack journal lines either.
    if (created) this.journalAdd("spawn-refused-card", thread, `${title} - the reader has a card naming the reason and the fix`);
    this.persist();
    this.emit();
    return card;
  }

  /** The refusal card above, closed when the same row or tree is finally carried out. Nothing to close is normal. */
  closeSpawnRefusalCard({ taskId = null, target = "" } = {}) {
    const key = this.spawnRefusalKey({ taskId, target });
    const card = this.alerts.find((a) => a.key === key && a.status === "open") || null;
    if (!card) return null;
    card.status = "done";
    card.closedAt = this.atIso();
    this.journalAdd("spawn-refused-cleared", card.thread || null, `${card.title} - settled: the same line was carried out, so the card is closed`);
    this.persist();
    this.emit();
    return card;
  }

  /**
   * THE RUN IDS THE QUEUES STILL KNOW, with the session each was started on and the tree it works in (queue row
   * 1077). The job store is not the only durable record of a run: a queue row keeps its own `runId`, `thread` and
   * `worktree` across a panel reset, a trimmed job store or a fresh clone. So when the boot session pass finds an
   * open gateway session with no live job, this is where the run id that explains it comes from - and the pass
   * reports `run <id> in <tree>` instead of closing a session whose work the runs API still holds.
   *
   * Read-only: every assistant's queue file, no network, no write. One entry per (row, session) pair, so a row that
   * has carried several threads gives the pass each of them.
   * @returns {Array<{session: string, runId: string, tree: string|null, row: number|null, assistantId: string}>}
   */
  queuedRunPointers() {
    const out = [];
    for (const rec of this.assistants || []) {
      let tasks = [];
      try {
        tasks = readQueueFile(this.queuePathOf(rec)).tasks || [];
      } catch {
        continue; // an unreadable queue is not evidence about any run
      }
      for (const task of tasks) {
        const runId = String(task?.runId || "").trim();
        if (!runId) continue;
        const sessions = new Set(
          [task?.thread, ...(Array.isArray(task?.threads) ? task.threads : [])]
            .map((s) => String(s || "").trim())
            .filter(Boolean),
        );
        for (const session of sessions) {
          out.push({
            session,
            runId,
            tree: String(task?.worktree || "").trim() || null,
            row: Number(task?.id) > 0 ? Number(task.id) : null,
            assistantId: String(rec.id || ""),
          });
        }
      }
    }
    return out;
  }

  /**
   * The run ids of a row's own cards that the RUNS API has called DEAD. A disruption re-issue is allowed on that
   * verdict and on nothing else, so the async callers (`startSpawn`, `spawnCheck`, `cutForRow`, the harvest) ask
   * here and hand the ids into the sync row check; no other caller pays for a network read. A run the gateway has
   * forgotten (404), an unreadable answer and a run with no status are all NOT dead and stay out of the set.
   *
   * EVERY RUN THE ROW CHECK CAN READ, not only the row's current thread's job (queue row 1052). `liveRunOfRow`
   * answers from four places, and the row's stored thread is only the first of them: a cut that stamped `queueRow`
   * on its job, a job on a thread the row has carried, and a SPAWN line in a run's prompt all name the row too.
   * Asking about one of them left the other three reading as live for ever - a row whose only run the runs API
   * called DEAD was refused `task-live` on every form, which is the "dead runs cleared" half of this row.
   * @returns {Promise<Set<string>>}
   */
  async deadRunIdsFor(rec, taskId) {
    const dead = new Set();
    const id = Number(taskId);
    if (!rec || !Number.isFinite(id) || id <= 0) return dead;
    const task = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === id) || null;
    if (!task) return dead;
    const candidates = liveRunsOfRow({
      task,
      jobs: typeof this.jobs?.list === "function" ? this.jobs.list() : [],
      isLive,
      sameQueue: (job) => (String(job?.assistantId || "").trim() || PRIMARY_ASSISTANT) === String(rec.id),
    });
    const seen = new Set();
    for (const found of candidates) {
      const runId = String(found?.runId || "").trim();
      if (!runId || seen.has(runId)) continue;
      seen.add(runId);
      const run = await this.jobs.runStateOf(runId);
      if (runVerdict(run).dead) dead.add(runId);
    }
    return dead;
  }

  /** The recorded overlap this row was allowed to start with, or null. Read-only, and only for the journal at the cut. */
  taskLaneAllowed(who, taskId) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const check = this.taskRowCheck(rec, id);
    return check && check.allowed === true ? check : null;
  }

  /**
   * The row check with its context gathered: the other assistant whose queue holds the id (when this one does
   * not), and the live run on the row's current thread. One function, so the cut's refusal and the pre-flight
   * route ask exactly the same question of the same three places - the words are lib/spawn-check.js `rowRefusal`.
   * @returns {{check:string, code:string, reason:string, remedy:string}|null}
   */
  taskRowCheck(rec, id, { tree = null, deadRunIds = null, deferSameTree = false, rowToken = false, rowAssistant = null } = {}) {
    const out = readQueueFile(this.queuePathOf(rec));
    const task = out.tasks.find((t) => Number(t.id) === id) || null;
    // A QUALIFIED ID SAYS WHICH QUEUE IT MEANS (queue row 1052). `ROW task assistant-3#12` is the spelling the panel
    // writes in its own notes, and the parser now reads it back; the assistant it names is answered here. Naming
    // THIS assistant is the ordinary row, resolved below. Naming another one is refused by name: an id still names a
    // row in the queue of the assistant carrying the line out, which is the reader's rule, so the qualified spelling
    // is a way to SAY which queue the number belongs to, never a way to link another assistant's row from here.
    const sayWho = String(rowAssistant ?? "").trim().toLowerCase();
    if (sayWho && sayWho !== String(rec.id).trim().toLowerCase()) {
      const named = this.assistantRef(sayWho);
      if (!named) {
        return {
          check: CHECK_ROW,
          code: "assistant-unknown",
          reason: `${rowToken ? "ROW" : "task"} #${id} is written as ${sayWho}'s row, and this panel has no assistant ${sayWho}`,
          remedy: `drop the assistant from the id (\`${rowToken ? "ROW" : "task"} ${id}\`) to name ${rec.name}'s row, or correct the assistant's id`,
        };
      }
      const theirs = readQueueFile(this.queuePathOf(named)).tasks.find((t) => Number(t.id) === id) || null;
      const where = String(theirs?.worktree || "").trim() || "no tree";
      return {
        check: CHECK_ROW,
        code: "task-foreign",
        reason: `${rowToken ? "ROW" : "task"} #${id} is written as ${named.name}'s row, and this line is carried out by ${rec.name}${theirs ? ` - ${named.name}'s #${id} names the tree ${where}` : `, whose queue holds no #${id}`}; an id names a row in the queue of the assistant carrying the line out`,
        remedy: `write \`${rowToken ? "ROW" : "task"} ${id}\` with no assistant to link ${rec.name}'s row of that number, or write the SPAWN on ${named.name}'s thread to work its #${id}`,
      };
    }
    // A foreign id is worth naming: it is the mistake this check exists for, and "no such task" would send its
    // author looking for a typo instead of the other assistant's queue. EVERY queue that holds the number is
    // collected, with the row it names, so a refusal can print both rows and both trees - two assistants' queues
    // reuse #860, and the tree one of them records belongs to work the other assistant never asked for.
    const others = task
      ? []
      : (this.assistants || [])
          .filter((a) => String(a.id) !== String(rec.id))
          .map((a) => {
            const row = readQueueFile(this.queuePathOf(a)).tasks.find((t) => Number(t.id) === id) || null;
            return row ? { id: String(a.id), name: String(a.name || a.id), task: row } : null;
          })
          .filter(Boolean);
    // A row that already has a live worker is the duplicate this check exists to stop a beat later than a state
    // word can: a SPAWN can be written the moment the row reads `running` (or after a requeue that left the old
    // run going), and a second cut for it puts two agents on the same files. The holding thread is named because
    // it is the one place the author can go and look - its console is the work already in flight.
    //
    // THE ROW'S LIVE RUN, NOT ONLY ITS CURRENT THREAD'S (queue row 771), AND NOT ONLY A LINK THE HARVEST WROTE
    // (queue row 926). `liveRunOfRow` looks the way the queue's own liveness derivation does: the run the row NAMES
    // first, then the row the JOB says its cut was for, then a live job on any of the row's threads, then a SPAWN line
    // in a run's prompt. The old lookup read `currentThread(task)` alone, so a row whose stored thread pointed at a
    // dead run looked idle while a re-issued run worked it under another thread - and a SPAWN cut a duplicate landing
    // tree. The row's own queue scopes the two id-based places (`sameQueue`): another assistant's job cut for its own
    // #926 is not this #926's run.
    const thread = task ? currentThread(task) : null;
    const candidates = task
      ? liveRunsOfRow({
          task,
          jobs: typeof this.jobs?.list === "function" ? this.jobs.list() : [],
          isLive,
          sameQueue: (job) => (String(job?.assistantId || "").trim() || PRIMARY_ASSISTANT) === String(rec.id),
        })
      : [];
    // A run the runs API has called DEAD is not a live worker, however the card still reads: that is the disruption
    // re-issue (lib/reuse-policy.js, case 1), and only the async callers that asked for the verdict hand the ids in.
    //
    // THE WALK, NOT THE HEAD (queue row 1052). The candidates arrive in strength order, and a row can be named by
    // several runs - a re-issued run beside the previous one that never settled. Reading only the head let a DEAD
    // head hide a live run behind it, and reading only the store's word let a DEAD run hold a row for ever. So the
    // first candidate NOT proven dead is the live one, and `null` means every run the row names is dead or none is.
    const dead = deadRunIds instanceof Set ? deadRunIds : new Set();
    const found = candidates.find((c) => !(c.runId && dead.has(String(c.runId)))) || null;
    const liveJob = found?.job || null;
    const live = liveJob;
    // A SPAWN IN the SAME tree the live card stands in is the disruption shape, and the DEAD verdict for that run is
    // the CUT's to read (lib/jobs.js `runStateOf`), where the refusal names the run and its state. The one caller that
    // cannot make that read is the synchronous harvest, and it says so with `deferSameTree`: there the row check does
    // not refuse the line a beat before the cut can allow it. `startSpawn` has the set and does not need to defer.
    const sameTree = Boolean(deferSameTree && live && tree) && normPath(String(jobTreePath(live) || "")) === normPath(String(tree || ""));
    // A CLOSED ROW ELSEWHERE IS NOT A CONTENDER (queue row 1369): `otherName`/`otherRow` name the row this line would
    // be confused with, so they may only carry an OPEN one. `others` still travels whole, and `rowRefusal` splits it.
    const openOther = others.find((h) => !rowIsClosed(h.task)) || null;
    // AN ARM ANSWERS FROM THE ROWS IT SEEDED, AND SAYS SO WHEN IT HAS NONE (queue row 1650). A run's panel instance
    // is built on an assistant state of its own; when that state is empty - left empty on purpose, or a seed that
    // could not reach its live store - the refusal must name the arm and the count the live store holds, because
    // "no task #N" sent three SPAWNs looking for a typo in a row that existed all along. Read only when this panel IS
    // an arm and the row was not found: the live board pays nothing for this, and the arm pays one file read.
    const armFacts = task ? null : this.armStateFacts(rec);
    const row = rowRefusal({ tasks: out.tasks, taskId: id, assistantName: rec.name, otherName: openOther?.name || null, otherRow: openOther?.task || null, others, thread: live ? String(live.thread || thread || "").trim() || null : thread, live: sameTree ? null : live, via: live ? found?.via || null : null, rowToken, arm: armFacts });
    if (row) return row;
    // THE LANE, the second check beside the per-tree guard: another LIVE job's row claims one of this row's files.
    // One function (`taskLaneCheck`, over lib/spawn-check.js `laneRefusal`) answers the pre-flight route AND the cut,
    // so GET /api/assistant/spawn-check cannot say ok for a row the digest prints SKIP for. This is called only after
    // the row check passes: a parked, finished or already-live row is refused in its own terms first.
    return this.taskLaneCheck(out.tasks, task, { deadRunIds: dead });
  }

  /**
   * The lane holders of one row: every OTHER row a live job is working, in the SAME PROJECT, whose files this row
   * also claims. The liveness is `runLiveness`, the queue's own derivation - the run the row NAMES first, then a live
   * run on its thread, with a pipeline round's own ledger before either - so a row the digest reads as live here is a
   * row the cut treats as a holder. The files of the holder travel with it; `liveRowHolders` decides the overlap with
   * the shared matcher, and the PROJECT is part of that key (queue row 1306): a row in another repository's checkout
   * claims a different directory even when it spells the path the same.
   * @returns {Array<{id:number, thread:string|null, jobId:string|null, runs:string[], status:string|null, files:string[]}>}
   */
  taskLaneHolders(tasks = [], task = null) {
    if (!task || !Array.isArray(task.files) || !task.files.length) return [];
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
    return liveRowHolders({
      task,
      rows: tasks,
      project: this.projectNameOfRow(task),
      liveness: (row) => {
        const live = runLiveness(row, { jobs, isLive });
        if (live.live !== true) return { live: false };
        const thread = currentThread(row);
        // A "thread" guess carries no run record; the live job on that thread is the holder an author can go and read,
        // and naming it is what makes the remedy actionable.
        const job = live.run || (thread ? jobs.find((j) => String(j.thread || "") === thread && isLive(j)) || null : null);
        return {
          live: true,
          thread: job?.thread || live.thread || thread || null,
          jobId: job ? runIdOfJob(job) : runIdOfJob({ runId: row.runId }) || null,
          // EVERY NAME OF THAT RUN (lib/lane-allow.js): the gateway's run id, the panel's own job id, and the id the
          // row recorded. An exception written against any one of them has to cover this row, or the door and the
          // check are talking about two different holders (queue row 1306).
          runs: [job ? runIdOfJob(job) : null, job?.id || null, row.runId || null].filter(Boolean),
          // The digest lowercases the run's status through `runLiveness`; the same spelling here is what makes the two
          // sentences comparable character for character.
          status: String(job?.status || live.status || "running").toLowerCase(),
        };
      },
    });
  }

  /**
   * The project a queue row is about, as a NAME: its own field when the cut that made it wrote one, otherwise the
   * project whose checkout contains the row's tree. A row with neither answers "" - silence, never a guess.
   */
  projectNameOfRow(row = null) {
    const named = String(row?.project || "").trim();
    if (named) return named;
    const tree = String(row?.worktree || "").trim();
    if (!tree) return "";
    const hit = projectForTree(tree, typeof this.getProjects === "function" ? this.getProjects() || [] : []);
    return String(hit?.name || "").trim();
  }

  /**
   * The lane check for one row, in the ONE sentence the digest prints and the cut refuses with. A refusal is
   * `{check:"lane", code:"file_busy"}`; a recorded exception is `{code:"lane_allowed", allowed:true}` and is NOT a
   * refusal, so the caller carries it as a note (the same way `heldTreeWork` is carried).
   * @returns {{check:string, code:string, reason:string, remedy:string, allowed?:boolean}|null}
   */
  taskLaneCheck(tasks = [], task = null, { deadRunIds = null } = {}) {
    // A holder whose run the runs API has called DEAD holds no files: it is the disruption case, not a lane.
    const dead = deadRunIds instanceof Set ? deadRunIds : new Set();
    const holders = this.taskLaneHolders(tasks, task).filter((h) => !(h?.jobId && dead.has(String(h.jobId))));
    return laneRefusal({ task, holders });
  }

  // ---- THE LANE AT THE CUT, AND THE CUT AS ONE TRANSACTION -------------------------------------
  //
  // Two defects, measured on 2026-12-01, both through the same seam.
  //
  // THE LANE. A row's files are a claim, and the lane above compares two claims - which answers only when both rows
  // made one. A cut is usually made before anybody writes the files down, and the board learned about three overlaps
  // that night from collision cards raised AFTER both trees had written to one file. `cutLaneCheck` computes the files
  // the cut will touch (the row's claim plus every repo path its brief names, lib/cut-receipt.js `cutFiles`) and asks
  // the live TREES what they hold (`liveTreeHolders`, over the collision detector's own measurement). A held file is a
  // REFUSAL whose remedy is the tree that already holds it: start in it if this is the same job, or land it first.
  //
  // THE CUT. A SPAWN produced a tree with no job (the gateway refused the run after `makeWorktree` had run) and another
  // produced nothing with no refusal (the spawner resolved with no run and the caller returned null). `cutForRow` is
  // the one function that performs the whole act - validate the row, resolve the project, ask the lane, cut the branch
  // and the tree and start the job, then link the row - and it leaves the row with ONE record of what happened:
  // `{tree, branch, runId, thread, at}` when all four exist, `{refused, reason, at}` when they do not. A cut whose job
  // cannot start is ROLLED BACK (branch and tree removed, verified through git) before the refusal is written, so a
  // tree with no job cannot outlive the cut that made it.

  /**
   * The files a cut says it will touch, EACH WITH THE SOURCE that named it: `"row"` for the row's own `files` field,
   * `"brief"` for a repo path the brief's prose asks for. The refusal repeats the source so its reader knows what to
   * change (queue row 1092).
   */
  cutFileClaims(spec = {}) {
    return cutFileSources({ prompt: spec.prompt || "", task: spec.taskRow || null });
  }

  /** The files a cut says it will touch: its row's claim, then every repo path its brief names. */
  cutFilesFor(spec = {}) {
    return cutFiles({ prompt: spec.prompt || "", task: spec.taskRow || null });
  }

  /**
   * THE LANE AND THE TWO CAPS, as ONE answer for a FRESH cut - whoever asked. A row-carrying line used to meet them
   * inside `cutForRow` and a keyless one met neither, so the same assistant with the same live trees was refused
   * `tree_cap_assistant` for `SPAWN ROW <id>` and accepted for the identical line without it (queue row 1051). Both
   * halves and the dry run now ask this one method, so a green pre-flight and a keyless cut cannot disagree.
   * @returns {Promise<object|null>} the refusal, or null when nothing stands in the cut's way
   */
  async cutObstacleCheck(spec = {}) {
    if (spec.existing) return null;
    // THE ORDER IS lib/spawn-check.js `cutRefusalFor`'s, not this line's (queue row 1764). The lane is measured
    // first and the caps only when the lane is clear - the refusal that fires is the first in the cut's order, and
    // measuring the caps for a lane-refused cut would be work for an answer nobody reads. The DECISION (which check
    // is the answer, and that a note never is) lives in that one function, which the pre-flight calls with the same
    // readings, so the two doors cannot disagree about which reason wins.
    const lane = await this.cutLaneCheck(spec);
    return cutRefusalFor({ lane, cap: lane ? null : this.cutCapCheck(spec) });
  }

  /**
   * The lane a FRESH cut would open: a live tree already holds one of the files this cut says it will touch. A
   * refusal names the tree and offers it; a recorded `laneAllow` covering the file and the holder makes it a note.
   * @returns {{check:string, code:string, reason:string, remedy:string, allowed?:boolean}|null}
   */
  async cutLaneCheck(spec = {}) {
    const holders = await this.cutLaneHolders(spec);
    if (!holders.length) return null;
    return treeLaneRefusal({ task: spec.taskRow || null, holders, allows: Array.isArray(spec.taskRow?.laneAllow) ? spec.taskRow.laneAllow : null });
  }

  /**
   * The live trees a FRESH cut would share files with, in two passes and for one reason: the store says which run
   * stands in a tree, and the GATEWAY says whether that run is still there. A run the runs API calls dead holds
   * nothing (queue row 899), so the same `runVerdict` the disruption re-issue is built on answers here too. One
   * read per run id, and an unreadable answer is not a dead run.
   * @returns {Promise<Array>}
   */
  async cutLaneHolders(spec = {}) {
    const claims = this.cutFileClaims(spec);
    const files = claims.map((claim) => claim.file);
    if (!files.length) return [];
    const sources = Object.fromEntries(claims.map((claim) => [claim.file, claim.sources]));
    const project = this.resolveProject(spec.project || spec.target || "") || null;
    const rows = typeof this.getRows === "function" ? this.getRows() || [] : [];
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() || [] : [];
    const allows = Array.isArray(spec.taskRow?.laneAllow) ? spec.taskRow.laneAllow : null;
    const holders = liveTreeHolders({ files, rows, jobs, project, taskId: spec.taskId, allows, sources });
    if (!holders.length) return [];
    const dead = new Set();
    for (const holder of holders) {
      const runId = String(holder.runId || "").trim();
      if (!runId || typeof this.jobs?.runStateOf !== "function") continue;
      try {
        const run = await this.jobs.runStateOf(runId);
        if (runVerdict(run).dead) dead.add(runId);
      } catch {
        /* a runs API that will not answer is not evidence of a dead run */
      }
    }
    return dead.size ? holders.filter((h) => !(h.runId && dead.has(h.runId))) : holders;
  }

  /**
   * The turnover branch a FRESH cut would join, or "" when it joins none. The SPAWN's own `FROM` wins (it is the
   * parent the caller named); otherwise the project's branch for this row's key, then the project's first turnover
   * branch - the same order lib/jobs.js resolves a container in. Only a name that IS a turnover branch is answered:
   * a cut from main has no branch cap, and saying `main` here would cap the base itself.
   * @returns {string}
   */
  cutCapBranchFor(spec = {}) {
    const named = String(spec.from ?? "").trim();
    if (named && isTurnoverBranch(named)) return named.replace(/^refs\/heads\//, "").replace(/^origin\//, "");
    const project = this.resolveProject(String(spec.project || spec.target || "").trim()) || null;
    if (!project) return "";
    const key = Number(spec.taskId) > 0 ? turnoverRowKey(spec.taskId, spec.assistantId) : String(spec.turnoverKey ?? "").trim();
    // The same rule lib/project-turnover.js `turnoverLookup` applies: a named key answers its own branch; with no
    // key, a list that files branches per key answers NOTHING (the reader ruled that out on 2026-11-28), and a list
    // with one entry, or no keys, answers that one branch.
    const list = turnoverBranchesOf(project);
    const branch = key
      ? String(turnoverBranchForKey(project, key) || "").trim()
      : list.length > 1 && list.some((entry) => String(entry?.key || "").trim())
        ? ""
        : String(turnoverBranchOf(project) || "").trim();
    return isTurnoverBranch(branch) ? branch : "";
  }

  /**
   * THE CAPS a fresh cut meets: the live child trees a turnover branch may hold, and the live trees one assistant may
   * hold. Both numbers are the reader's, read from this panel's config.json (`treeCapPerBranch`, `treeCapPerAssistant`)
   * with the compiled defaults behind them, so Settings can move them without a rebuild. Measured from the board's
   * rows and the job store (`liveTreeCaps`), and refused by `treeCapRefusal` in the SAME step and the SAME block as
   * the lane - so there is one place that says no, one receipt and one card, and the cap is not a second opinion that
   * can drift from the cut.
   *
   * A COUNT TAKEN WHILE THE PANEL IS STILL RE-ATTACHING IS A FLOOR (queue row 1230). `liveTreeCaps` hands back the
   * restored runs nobody has answered for yet beside the holders, and `treeCapRefusal` refuses a cut whose count plus
   * those cards would reach the cap - "the panel is still resolving runs" - rather than letting a seventh tree land on
   * a cap of six measured against four. The caller needs to do nothing: the same two arrays travel in the same answer.
   * @returns {{check:string, code:string, reason:string, remedy:string}|null}
   */
  cutCapCheck(spec = {}) {
    const project = this.resolveProject(String(spec.project || spec.target || "").trim()) || null;
    const rows = typeof this.getRows === "function" ? this.getRows() || [] : [];
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() || [] : [];
    const measured = liveTreeCaps({
      rows,
      jobs,
      project,
      branch: this.cutCapBranchFor(spec),
      assistantId: String(spec.assistantId ?? "").trim() || null,
      taskId: spec.taskId,
      // The trees this cut would REUSE are not trees it would add. `reuseKeyPaths` is the spawner's own key (the row's
      // recorded tree, then the dirs its phrase names), so a cap refusal can never block a reuse the cut would make.
      excludePaths: reuseKeyPaths({ phrase: spec.phrase || "", row: spec.taskRow || null, rows, jobs }),
    });
    // The numbers IN FORCE for THIS cut: read on every check, never captured at boot, because the settings route
    // applies a save to the live config object and the very next SPAWN must meet the new number.
    const branchLimit = treeCapOrDefault(this.config?.treeCapPerBranch, TREE_CAP_PER_BRANCH);
    const assistantLimit = treeCapOrDefault(this.config?.treeCapPerAssistant, TREE_CAP_PER_ASSISTANT);
    return treeCapRefusal({ task: spec.taskRow || null, ...measured, branchLimit, assistantLimit });
  }

  /**
   * THE CONTAINER A KIND TURNOVER CUT WOULD STAND ON, refused when it has already landed (queue row 1764).
   *
   * The cut asks this inside `jobs.makeWorktree` while it plans the feature's container; the pre-flight asks it here,
   * a minute before the line, so a check cannot answer ok for a line the cut has already decided to refuse. Both
   * sides read the SAME branch (`jobs.turnoverContainerCheck` plans it with the project's own turnover policy for
   * this row's key) and the SAME sentence (`turnoverLandedRefusal`), and the answer travels through `cutRefusalFor`
   * with every other reason, so the order the cut refuses in is one list.
   *
   * WHICH CUT IS A CONTAINER CUT. The kind is the LINE's word when the query states one, else the ROW's own kind -
   * the row's kind is what the cut holds a line to (`kind-mismatch`), so a row filed as `turnover` can only be
   * carried out by a KIND turnover line, and that is the cut this answers for. A SPAWN IN names a tree that already
   * stands, so it cuts no container and nothing is asked.
   *
   * READ ONLY: one planning call and four git reads (the branch's tip, main's ref, the ancestry test and its reflog).
   *
   * THE KEY IS THE CUT'S OWN (queue row 1794). A `ROW <id>` line links the row and files under NO campaign key
   * (`lib/assistant.js` `cutForRow`), so the cut asks the container with `key: ""` and a project whose list carries one
   * keyless entry answers that branch. A check that asked with `task <assistant>#<id>` for the same line planned a
   * brand-new container that could not have landed, and answered ok - the measured disagreement. `rowToken` is what
   * tells the two apart, and it is the flag `spawnCheck` already carries.
   * @returns {Promise<{check:string, code:string, reason:string, remedy:string}|null>}
   */
  async cutContainerCheck({ row = null, project = null, taskId = null, assistantId = null, kind = null, rowToken = false } = {}) {
    const stated = String(kind ?? "").trim().toLowerCase() || String(row?.kind ?? "").trim().toLowerCase();
    if (stated !== "turnover") return null;
    if (!project || typeof this.jobs?.turnoverContainerCheck !== "function") return null;
    const id = Number(taskId);
    const key = !rowToken && Number.isFinite(id) && id > 0 ? turnoverRowKey(id, assistantId) : "";
    let measured = null;
    try {
      measured = await this.jobs.turnoverContainerCheck({
        project,
        key,
        phrase: String(row?.title || "").trim(),
        mainBranch: project.mainBranch || "main",
      });
    } catch {
      // A container that cannot be measured is not evidence of a landed one: the cut still plans it, and a refusal
      // invented here would stop a line the cut would take.
      measured = null;
    }
    const landed = measured?.landed || null;
    if (!landed) return null;
    return cutRefusalFor({
      // THE SAME SENTENCE, WITH THE SAME FACTS THE CUT HAS (queue row 1794): which ref the tip was measured on (a local
      // branch or the remote-tracking one) decides whether the operator's repair is `git push origin --delete` or a
      // local delete, and `recorded` says whether the project's turnover list still names the branch - the field the old
      // sentence blamed for a wall that was the branch.
      container: turnoverLandedRefusal({
        name: landed.name,
        mainRef: landed.mainRef,
        key: measured.key || "",
        where: landed.where,
        recorded: measured.recorded,
      }),
    });
  }


  /**
   * Write one cut receipt on a row, silently, through the queue's own `editTask`: the REFUSAL half, and the repair a
   * caller needs when the receipt could not ride the linking write. A receipt that cannot be written is journalled
   * rather than thrown - the refusal it records has already been decided, and a row left unwritten is a fact the
   * journal has to carry.
   * @returns {object|null} the row after the write
   */
  stampCutReceipt(who, taskId, receipt) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0 || !receipt) return null;
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const file = this.queuePathOf(rec);
    let out;
    try {
      out = readQueueFile(file);
    } catch (e) {
      this.journalAdd("spawn-queue-unlinked", null, `#${id}: the cut receipt could not be read back (${reasonOf(e)})`);
      return null;
    }
    const edited = editTask(out.tasks, id, { cut: receipt });
    if (!edited) return null;
    try {
      this.writeQueue(file, edited.tasks, out.nextId);
    } catch (e) {
      this.journalAdd("spawn-queue-unlinked", null, `#${id}: the cut receipt could not be written (${reasonOf(e)})`);
      return null;
    }
    this.emit();
    return edited.task;
  }

  /**
   * Undo the cut behind a job that could not start: the branch and the tree are removed through
   * `lib/cut-receipt.js` `rollbackCut`, which refuses anything that is not a `.worktrees/` tree of the project and
   * proves the two removals against git's own lists. Nothing here removes a tree the panel did not cut.
   *
   * `cut` names the tree and branch explicitly, for the callers that have NO job record to read them from: the
   * feature container an answered turnover question cut (lib/turnover-ask.js), which no run ever claimed. The
   * job's own fields are still the first answer when a job exists.
   * @returns {Promise<{ok:boolean, steps:Array, treeGone:boolean, branchGone:boolean, refused?:string}>}
   */
  async rollbackCutFor(spec = {}, job = {}, cut = null) {
    const tree = String(cut?.tree || job?.worktreePath || "").trim();
    const branch = String(cut?.branch || job?.branch || "").trim();
    const project =
      this.resolveProject(String(spec.project || job?.project || "").trim()) ||
      this.resolveProject(String(job?.projectPath || tree).trim()) ||
      null;
    const repo = String(project?.path || job?.projectPath || "").trim();
    let out;
    try {
      out = await rollbackCut({ repo, tree, branch, git: (cwd, args, timeout) => gitIn(cwd, args, timeout) });
    } catch (e) {
      out = { ok: false, steps: [], treeGone: false, branchGone: false, refused: reasonOf(e) };
    }
    const line = out.ok
      ? `rolled the cut back: ${tree}${branch ? ` and ${branch}` : ""} removed - no tree is left without a job`
      : `the cut could NOT be rolled back${out.refused ? ` (${out.refused})` : ""}: ${tree}${branch ? ` and ${branch}` : ""} may still stand`;
    this.journalAdd("cut-rolled-back", job?.thread || null, line);
    this.onLog(`assistant: ${line}`);
    return out;
  }

  /**
   * Every queue row that records one worktree path, with the assistant whose queue holds it. Read-only. The campaign
   * key `task <id>` is filed per PROJECT, so two assistants' rows that reuse a number resolve to one branch; this is
   * the read that says whose row actually works the tree that branch stands on.
   * @returns {Array<{assistantId:string, name:string, task:object}>}
   */
  rowHoldersOfTree(tree) {
    const at = normPath(String(tree || ""));
    if (!at) return [];
    const out = [];
    for (const rec of this.assistants || []) {
      let tasks = [];
      try {
        tasks = readQueueFile(this.queuePathOf(rec)).tasks || [];
      } catch {
        continue;
      }
      const row = tasks.find((t) => normPath(String(t?.worktree || "")) === at) || null;
      if (row) out.push({ assistantId: String(rec.id), name: String(rec.name || rec.id), task: row });
    }
    return out;
  }

  /**
   * The cut, as one function: validate the row, resolve its project, ask the lane, perform the cut (branch, worktree,
   * job) and link the row with its receipt. Every exit leaves the row with one record:
   *
   *   a run started   `{tree, branch, runId, thread, at}` written in the linking queue write
   *   nothing started `{refused, reason, at}`, and a tree the cut already made is rolled back first
   *
   * `campaign` says whether this row's id is also the cut's campaign key: true for a leading task id (today's
   * behaviour), false for `ROW <id>`, which links the row and files under no key. `rowToken` only changes the wording
   * of the row refusals, so a ROW line reads back in its own terms.
   *
   * Throws what the callers already catch (`spawn-task` for the row, the spawner's own codes, `spawn-lane` for the
   * tree lane, `spawn-failed` for a job that could not start). A thrown refusal is journalled and given a card HERE,
   * once, so the harvest, the card's press and the route cannot describe the same refusal three ways.
   * @returns {Promise<{job:object|null, laneAllowed:object|null}>}
   */
  async cutForRow(who, taskId, spec = {}, { what = "", campaign = true, rowToken = false, dryRun = false } = {}) {
    const id = Number(taskId);
    // THE AUTHORING ASSISTANT, EXACTLY. `assistantRecord` falls back to Assistant #1 for an id it does not know, so
    // this line used to read #1's queue, #1's receipt file and #1's campaign key for a line stamped with an
    // assistant the panel does not have - the "in Assistant #3's queue, not Assistant #1's" refusal measured in the
    // corpus. The row is resolved against the AUTHORING assistant's queue, which is this record and no other; the
    // fallback below is for the reads a refusal writes after `spawnTaskCheck` has already refused an unknown id.
    const rec = this.assistantRef(who) || this.assistantRecord(who);
    // The assistant a QUALIFIED id named (`ROW task assistant-3#12`): the row check answers whether that queue is
    // this one. Carried here so the check and the cut read the same field.
    const rowAssistant = String((Number(spec.rowId) > 0 ? spec.rowAssistant : spec.taskAssistant) ?? "").trim() || null;
    // 1. VALIDATE: the row itself - missing, foreign, done, parked, or already live on its OWN run or thread.
    const reissueTree = spec.existing ? String(spec.target || "").trim() || null : null;
    // THE DEAD VERDICT IS ASKED FOR EVERY ROW-CARRYING LINE (queue row 1052), not only for a SPAWN IN. A row whose
    // only run the runs API has ended must be startable again on any form - a re-cut, a fresh tree, a tree that
    // stands - and it was refused `task-live` on all of them because this read happened only for a SPAWN IN. One
    // runs-API read per run the row names; nothing is asked when the row has no live-looking run at all.
    const deadRunIds = await this.deadRunIdsFor(rec, id);
    const refusal = this.spawnTaskCheck(who, id, { tree: reissueTree, deadRunIds, rowToken, rowAssistant });
    if (refusal && refusal.allowed !== true) {
      const reason = sentenceOf(refusal);
      // A DRY RUN reports the refusal and writes nothing: no journal line, no card, no receipt. It is the same check,
      // in the same place, so the answer a writer is given before the line exists is the sentence the cut would give.
      if (dryRun) return { job: null, refusal: { ...refusal, reason }, laneAllowed: null, deadRunIds: null };
      this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
      await this.raiseSpawnRefusalCard({
        what,
        target: spec.target || spec.project,
        taskId: id,
        reason: refusal.reason,
        remedy: refusal.remedy,
        code: refusal.code,
        line: spec.prompt,
        rawLine: spec.rawLine || "",
        turnId: spec?.turn?.id || null,
        who,
      });
      this.stampCutReceipt(who, id, refusedCut({ reason, code: refusal.code }));
      throw Object.assign(new Error(reason), { code: "spawn-task", journalled: true });
    }
    // The row passed, so what is left to carry is the recorded exception, if one covers this overlap. It is written
    // to the journal beside the cut rather than only answered at pre-flight: a waiver that only exists in a call the
    // author made is not a record of the decision the cut took.
    const laneAllowed = this.taskLaneAllowed(who, id);
    // 2. THE PROJECT. A SPAWN line names a project (a registry name), a path, or a directory inside one; the spawner
    // needs a name for a cut and a real directory for a SPAWN IN. Resolved here, after the row check so a bad id is
    // still the first answer, and before the cut so the lane can be scoped to the right project.
    if (!spec.existing && !spec.project) {
      const project = this.resolveProject(spec.target);
      if (!project) {
        const reason = `unknown project: ${spec.target}`;
        if (dryRun) return { job: null, refusal: { check: CHECK_TREE, code: "project-unknown", reason, remedy: PROJECT_REMEDY }, laneAllowed, deadRunIds };
        this.stampCutReceipt(who, id, refusedCut({ reason, code: "project-unknown" }));
        throw Object.assign(new Error(reason), { code: "spawn-project" });
      }
      spec.project = project.name;
    }
    if (spec.existing) {
      const project = this.resolveProject(spec.target);
      if (project && normPath(project.name) === normPath(spec.target)) spec.target = project.path;
    }
    // THE CAMPAIGN KEY CARRIES THE ASSISTANT, AND IT IS NOT WHAT A ROW TOKEN IS FOR. A row SPAWN files its cut under
    // `task <assistant>#<id>` (`turnoverRowKey`), so two assistants' #872 are two keys and the second cut does not
    // resolve to the first assistant's branch at all. What this block still refuses is the RECORD written before that
    // segment existed: a project entry filed as `task 872` (which `turnoverBranchForKey` still answers for the same
    // row) may name a container another assistant's row works. The container's tree is recorded by whichever queue's
    // row holds it, so ask that: when another assistant's row holds the tree and none of the asking assistant's rows
    // does, the legacy key is somebody else's feature. Refuse by name, naming both rows and both trees, and never
    // re-point the cut at a tree the line did not name.
    //
    // A `ROW <id>` cut skips this whole block: it files under NO campaign key, so there is no row key to be owned by
    // another project and nothing to refuse - the row is a LINK, which is the point of the token.
    if (!spec.existing && campaign) {
      const key = turnoverRowKey(id, rec?.id || who);
      // RULE 5, ASKED BEFORE THE CUT (queue row 1052). The registry-wide lookup makeWorktree refuses with
      // (`campaignOwnerFor`) used to live ONLY inside the spawner, so the line's dry run answered ok and the author
      // was told "the campaign is already filed on project X" a beat later, after the card had promised a cut. The
      // sentence is lib/project-turnover.js `campaignOwnerRefusal` - the same one the spawner throws - so the two
      // doors cannot word the same obstacle twice, and nothing is cut where a campaign belongs to another project.
      const owner = typeof this.jobs?.campaignOwnerFor === "function" ? this.jobs.campaignOwnerFor(spec.project, key) : null;
      const owned = campaignOwnerRefusal({ key, owner, project: this.resolveProject(spec.project) || spec.project });
      if (owned) {
        const reason = sentenceOf(owned);
        if (dryRun) return { job: null, refusal: { ...owned, reason }, laneAllowed, deadRunIds };
        this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: spec.target || spec.project,
          taskId: id,
          reason: owned.reason,
          remedy: owned.remedy,
          code: owned.code,
          line: spec.prompt,
          rawLine: spec.rawLine || "",
          turnId: spec?.turn?.id || null,
          who,
        });
        this.stampCutReceipt(who, id, refusedCut({ reason, code: owned.code }));
        throw Object.assign(new Error(reason), { code: "spawn-campaign", journalled: true, reason: owned.reason, remedy: owned.remedy });
      }
      const branch = this.jobs && typeof this.jobs.turnoverBranchFor === "function" ? String(this.jobs.turnoverBranchFor(spec.project, key) || "").trim() : "";
      const project = branch ? this.resolveProject(spec.project) : null;
      const container = project && project.path ? path.join(project.path, ".worktrees", branch.replace(/[\\/]+/g, "-")) : "";
      const holders = container ? this.rowHoldersOfTree(container) : [];
      const mine = holders.some((h) => String(h.assistantId) === String(rec.id));
      const foreign = mine ? null : holders.find((h) => String(h.assistantId) !== String(rec.id)) || null;
      if (foreign) {
        let asking = null;
        try {
          asking = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === id) || null;
        } catch {
          asking = null;
        }
        const where = (row) => String(row?.worktree || "").trim() || "no tree";
        const reason =
          `the campaign \`${key}\` is already filed on ${project?.name || spec.project} as \`${branch}\`, and that ` +
          `container is #${foreign.task.id} in ${foreign.name}'s queue (tree ${where(foreign.task)}), not #${id} in ` +
          `${rec.name || rec.id}'s queue (tree ${where(asking)}) - ids are per assistant, so a row id is read against the ` +
          `asking assistant's queue and never chooses another assistant's tree`;
        const remedy = `cut this row on ${foreign.name}'s thread if it is that feature, or re-file it under a key of its own - the container \`${branch}\` belongs to #${foreign.task.id} in ${foreign.name}'s queue`;
        if (dryRun) return { job: null, refusal: { check: CHECK_TREE, code: "campaign-owned-row", reason, remedy }, laneAllowed, deadRunIds };
        this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: spec.target || spec.project,
          taskId: id,
          reason,
          remedy,
          code: "campaign-owned-row",
          line: spec.prompt,
          rawLine: spec.rawLine || "",
          turnId: spec?.turn?.id || null,
          who,
        });
        this.stampCutReceipt(who, id, refusedCut({ reason, code: "campaign-owned-row" }));
        throw Object.assign(new Error(reason), { code: "spawn-campaign", journalled: true, reason, remedy: `cut this row on ${foreign.name}'s thread, or re-file it under a key of its own` });
      }
    }
    // 3. THE LANE AND THE CAPS THE CUT WOULD OPEN. A fresh cut only: a SPAWN IN starts in a tree that already
    // stands, where the held-tree and fitness checks are the answer. Nothing is cut here - both checks are computed
    // from the brief, the board's live trees and the job store, which is the whole point of asking before the tree
    // exists. They share this one block so there is ONE place that says no: one receipt, one card, one code.
    const treeLane = await this.cutObstacleCheck(spec);
    if (treeLane && treeLane.allowed !== true) {
      const reason = sentenceOf(treeLane);
      if (dryRun) return { job: null, refusal: { ...treeLane, reason }, laneAllowed, deadRunIds };
      this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
      await this.raiseSpawnRefusalCard({
        what,
        target: spec.target || spec.project,
        taskId: id,
        reason: treeLane.reason,
        remedy: treeLane.remedy,
        code: treeLane.code,
        line: spec.prompt,
        rawLine: spec.rawLine || "",
        turnId: spec?.turn?.id || null,
        who,
      });
      this.stampCutReceipt(who, id, refusedCut({ reason, code: treeLane.code }));
      throw Object.assign(new Error(reason), {
        code: "spawn-lane",
        journalled: true,
        check: treeLane.check,
        reasonCode: treeLane.code,
        remedy: treeLane.remedy,
      });
    }
    // NOTHING REFUSED, SO A DRY RUN STOPS HERE. Every check the cut asks of the LINE and the BOARD has answered; what
    // is left is the spawner's own act (probe the gateway, make the branch and the tree, post the run), which a dry run
    // must not do. `ok: true` from this point is exactly "the cut would take this spec".
    if (dryRun) return { job: null, refusal: null, laneAllowed, deadRunIds, project: spec.project || null };
    // 4. THE CUT: branch, worktree and job. The spawner's own refusals keep their codes and their cards; every other
    // error still leaves a refusal on the row, because "nothing happened" is not an answer a reader can act on.
    let job;
    try {
      job = await this.spawner(spec);
    } catch (e) {
      if (e?.code === "tree_busy" || e?.code === "tree_unfit" || e?.check === CHECK_REUSE || isPolicyCutRefusal(e)) {
        this.journalAdd("spawn-refused", e.holder?.thread || null, `${what}: ${e.message} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: spec.target || spec.project,
          taskId: id,
          reason: e.reason || e.message,
          remedy: e.remedy || "",
          code: e.reasonCode || e.code,
          line: spec.prompt,
          rawLine: spec.rawLine || "",
          thread: e.holder?.thread || null,
          turnId: spec?.turn?.id || null,
          who,
        });
        e.journalled = true;
      }
      // THE ROW ASKS WHAT THE CUT MET. A rule's refusal is recorded as a refusal - the sentence the reader acts on,
      // marked with the fact that no tree was cut (lib/cut-refusal.js) - while any other error keeps its own wording.
      // A tree that is dirty, held by a live run, or stale is a policy refusal: nothing was created and the disk is
      // not the answer.
      //
      // A CUT THAT THREW AFTER IT MADE ITS TREE IS ROLLED BACK HERE (queue row 1799): the spawner's error carries the
      // tree it made (`e.cutTree`), and a failure the reader is about to read must not leave a worktree standing with
      // no job in it. The sentence says the removal happened, because "nothing was cut" and "a tree was cut and then
      // removed" are different facts to the author.
      let said = String(e?.message || e);
      if (e && typeof e === "object" && e.cutTree && !isPolicyCutRefusal(e)) {
        const rolled = await this.rollbackCutFor(spec, {}, { tree: e.cutTree, branch: e.cutBranch });
        const tail = rolled.ok
          ? "the branch and tree the cut made were rolled back"
          : `the cut could not be fully rolled back: ${rolled.refused || "git did not confirm the removals"}`;
        said = `${said}; ${tail}`;
        e.rolledBack = rolled.ok === true;
        if (e instanceof Error) e.message = said;
      }
      const reason = isPolicyCutRefusal(e) ? refusedLine(said) : said;
      this.stampCutReceipt(who, id, refusedCut({ reason, code: e?.reasonCode || e?.code || "spawn-failed" }));
      throw e;
    }
    // 5. THE CUT ASKED (lib/turnover-ask.js): the project's turnover policy put the feature's new branch on the
    // permission card. Nothing was cut and no run exists - the row parks on that card in `startSpawn` - so the row's
    // receipt says so rather than reading like a cut that produced nothing for no reason.
    if (job?.asked) {
      const asked = job.turnover && typeof job.turnover === "object" ? job.turnover : {};
      this.stampCutReceipt(
        who,
        id,
        refusedCut({
          reason: `the cut asked before it cut: ${clip(asked.title || "a turnover branch question", 120)} - nothing was cut, and the row waits on that card`,
          code: "turnover-ask",
        }),
      );
      return { job, laneAllowed, deadRunIds };
    }
    // 6. NOTHING STARTED. A spawner that resolves with no run used to be a silent null: no tree, no job, no refusal -
    // the half of the defect this record exists to make impossible.
    if (!job?.id) {
      const reason = "the spawner resolved with no run: nothing was started and nothing was cut";
      this.journalAdd("spawn-failed", null, `${what}: ${reason}`);
      this.stampCutReceipt(who, id, refusedCut({ reason, code: "spawn-nothing" }));
      throw Object.assign(new Error(reason), { code: "spawn-nothing", journalled: true });
    }
    // 7. A JOB THAT COULD NOT START. `lib/jobs.js` cuts the tree and then posts the run; a refused POST comes back as
    // a failed summary with no run id, and the tree it made is still on disk. That is the tree with no job: it is
    // rolled back and the row says why. A run that STARTED and then failed keeps its tree - the worker may have
    // written in it - so only "no run id" is rolled back.
    if (!job.runId && (job.status === "failed" || job.status === "cancelled")) {
      // A RULE'S REFUSAL CUT NOTHING, so there is nothing to roll back and the row must not read as a half-made tree.
      // The job's own `errorKind` says which failure this was (lib/cut-refusal.js): a policy refusal keeps its code on
      // the row, and the filesystem failure keeps the old rollback story.
      const refusedBeforeCut = job.errorKind === ERROR_KIND_REFUSED;
      const rolled = refusedBeforeCut ? { ok: true, nothing: true } : await this.rollbackCutFor(spec, job);
      const reason = String(job.error || `the run ended ${job.status} before it started`);
      const tail = refusedBeforeCut
        ? "nothing was cut, so there was nothing to roll back"
        : rolled.ok
          ? "the branch and tree the cut made were rolled back"
          : `the cut could not be fully rolled back: ${rolled.refused || "git did not confirm the removals"}`;
      // WHAT REFUSED THE START IS A REFUSAL, NOT A CUT THAT FOUND NOTHING (queue row 1295). `job.refusal` is the
      // classifier's reading of the non-2xx the run start was answered with (lib/jobs.js `runRefusalOf`): the
      // gateway's status and its own words. Without this line the whole path was journalled nowhere (`journalled:
      // true` promised one line and wrote none), so the command audit read a 402 start as "no job exists for the
      // <project> this line cut". The cut's own failures keep `spawn-failed`: a rule that said no, or git that could
      // not make the tree, is not a refusal by a provider and must not read as one.
      if (!refusedBeforeCut && job.refusal) {
        this.journalAdd("spawn-refused", null, `${what}: ${job.refusal.sentence} - nothing ran, and ${tail}`);
      }
      this.stampCutReceipt(who, id, refusedCut({ reason: `${reason}; ${tail}`, code: refusedBeforeCut && job.errorCode ? job.errorCode : "run-failed" }));
      // THE ROLLBACK IS SAID IN THE REFUSAL ITSELF, not only on the row (queue row 1799): the author reads the thrown
      // sentence, and "a tree was cut and then removed" is a different fact from "nothing was cut".
      throw Object.assign(new Error(`${reason}; ${tail}`), { code: "spawn-failed", journalled: true, rolledBack: rolled.ok });
    }
    // 8. LINK, with the receipt, in ONE queue write. The branch is the cut's own, or - for a SPAWN IN - the branch
    // the CALLER names (a stage start carries it from the row's record). Deliberately no git read between the job
    // existing and this write: a run the row learns about two macrotasks later is the window this record closes, and
    // a SPAWN IN is not a cut, so a line with no branch to name simply carries no receipt rather than stalling the link.
    const branch = String(job.branch || spec.branch || "").trim();
    const receipt = cutReceiptFor({ ...job, branch }, { at: new Date(this.nowMs()) });
    // HOW THE ROW WAS NAMED, on the attempt: `task` (the leading id), `row` (the ROW token), `prose` (the brief named
    // exactly one row) or `in` (a SPAWN IN). It is what a later reconciliation reads to know how the link was made.
    const via = spec.rowSource === "prose" ? "prose" : rowToken ? "row" : campaign ? "task" : spec.existing ? "in" : null;
    this.linkSpawnTask(who, id, job, { project: spec.project || null, cut: receipt, kind: spec.kind || null, via });
    return { job, laneAllowed, deadRunIds };
  }

  /**
   * Would a SPAWN carrying this row, and naming this tree, be refused - and what would fix it? The answer the panel
   * gives BEFORE the line is written (GET /api/assistant/spawn-check), computed from the functions the cut itself
   * refuses with: `taskRowCheck` is `spawnTaskRefusal`'s own body, `liveJobsInTree` is the tree lookup
   * `jobs.create` refuses the second cut on, the file-overlap refusal is `cutLaneCheck` - the same method
   * `cutObstacleCheck` runs at the cut - and the held-tree work note is read through `unfinishedTree`, the
   * function the reuse recommendation already decides with. A route that re-implemented any of them could answer
   * differently from the cut; this one cannot.
   *
   * READ ONLY: it reads the queue file, the job list, the scanned rows and the runs API. It starts nothing, writes
   * nothing and grants nothing, and `ok` is exactly "the cut would accept this".
   *
   * The three reuse cases (queue row 323, docs/using-the-board.md "Worktree reuse") are answered here as the cut
   * answers them, which is why this method is ASYNC: a disruption re-issue is allowed only on the runs API's own
   * DEAD verdict, and that read is the one fact neither the job store nor the scanned row holds. A LIVE run and the
   * row are REFUSALS. A dead run, a landed tree with no row and a coder/reviewer pair are NOTES: the cut accepts
   * them, so they ride in reason/remedy with `ok` left true.
   *
   * @returns {Promise<{ok:boolean, reason:string|null, remedy:string|null, checks:Array}>}
   */
  async spawnCheck({ assistantId = null, taskId = null, project = null, tree = null, rowToken = false, kind = null } = {}) {
    const checks = [];
    const where = String(tree ?? "").trim();
    const id = Number(taskId);
    const named = Number.isFinite(id) && id > 0 ? id : null;
    // ONE read per run id, shared by the row check and the tree check: a run that stands in both places is asked
    // about once, and every answer below is `runVerdict`'s reading of the same record.
    const runs = new Map();
    const askRun = async (job) => {
      const runId = String(job?.runId || "").trim();
      if (!runId) return null;
      if (!runs.has(runId)) runs.set(runId, await this.jobs.runStateOf(runId));
      return runs.get(runId);
    };
    let deadRunIds = new Set();
    if (named) {
      const wanted = String(assistantId ?? "").trim() || String(PRIMARY_ASSISTANT);
      // EXACT, so the `assistant-unknown` answer below can actually fire: `assistantRecord` falls back to #1, which
      // meant a pre-flight for an assistant this panel does not have silently checked #1's queue.
      //
      // WHOSE ROW IT IS stayed a refusal (queue row 1369): a check that named no assistant and found the id only in
      // another queue used to answer "names a row in more than one other queue" with a DONE row printed as a
      // contender. The fix belongs in the row check's own sentence (`rowRefusal` ignores a closed row), not in a
      // silent switch of queue: this route must never turn a cut the cut would refuse into `ok`.
      const rec = this.assistantRef(wanted);
      if (!rec) {
        checks.push({
          check: CHECK_ROW,
          code: "assistant-unknown",
          reason: `this panel has no assistant ${wanted}, so task #${named} has no queue to be checked against`,
          remedy: `name an assistant the panel has (the queue view lists them), or leave the assistant out to check Assistant #${PRIMARY_ASSISTANT}`,
        });
      } else {
        // The row's own card first: a run the runs API has ended must not read as a live worker just because the card
        // still says running. `deadRunIdsFor` asks about that one run; the tree's holder is asked below.
        deadRunIds = await this.deadRunIdsFor(rec, named);
        const row = this.taskRowCheck(rec, named, { tree: where || null, deadRunIds, rowToken });
        if (row) checks.push(row);
        // THE CUT'S FILE-OVERLAP TEST, ASKED BEFORE THE LINE (queue row 1143). On 2026-12-16 row #1142 read ok here
        // with an empty reason and an empty remedy, and the very next cut of it was refused because the row's files
        // met a live tree's changes. Nothing was re-implemented to fix it: `cutLaneCheck` IS the method the cut runs
        // (`cutObstacleCheck`, lib/assistant.js), over the same row, the same live trees and the same recorded
        // `laneAllow` exceptions, so `reason` and `remedy` are that function's own sentence - the live tree, the
        // file it holds, and the wait-for-that-thread form of the remedy included.
        //
        // ASKED FOR A NAMED TREE TOO (queue row 1714). This block used to run only when the query named no tree, on
        // the reading that a standing tree is a SPAWN IN and the cut applies no lane to it. That reading left row
        // 727's rule - a row whose own tree carries unlanded commits is still REFUSED when a live peer holds one of
        // its files - unenforced on exactly the shape it named: the pre-flight answered ok, the digest printed SKIP
        // for the same rows, and test/spawn-lane.test.js pinned the refusal that no longer came. The lane is a fact
        // about the two rows' files, not about which tree they name, so it is asked either way; `checks[0]` is the
        // refusal and the tree's own note rides beside it, which is what that case asserts.
        //
        // THE SAME PROJECT THE CUT WOULD HAVE. The cut resolves the project BEFORE it asks the lane; with none
        // resolved there is nothing to scope the live trees to, and the cut would refuse the line at its project
        // step first - so no overlap is invented across projects here.
        {
          let cutRow = null;
          try {
            cutRow = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === named) || null;
          } catch {
            cutRow = null;
          }
          const laneProject = this.resolveProject(String(project || cutRow?.project || "").trim()) || null;
          if (cutRow && laneProject) {
            const cutSpec = { taskRow: cutRow, taskId: named, project: laneProject.name || null, assistantId: wanted, existing: Boolean(where) };
            const lane = await this.cutLaneCheck({ taskRow: cutRow, taskId: named, project: laneProject.name || null });
            // THE CAPS AND THE CONTAINER, ASKED BEFORE THE LINE (queue row 1764). Measured 2026-12-31: the check
            // answered ok for row 1726 while the cut refused the same line for a turnover branch that had already
            // landed, and the two runs it killed left no tree, no commit and no final message. The row, the lane and
            // the tree were all asked; the CONTAINER never was. These two are the cut's own step 3 and the cut's own
            // container plan, called through the same methods (`cutCapCheck`, `cutContainerCheck`), and the answer is
            // chosen by `cutRefusalFor` - one list of reasons, one winner, for both doors.
            //
            // A SPAWN IN names a tree that already stands, so it adds no tree (no caps) and cuts no container:
            // `existing` is what both of those read, exactly as `cutObstacleCheck` reads it at the cut.
            const cap = where ? null : this.cutCapCheck(cutSpec);
            const container = where ? null : await this.cutContainerCheck({ row: cutRow, project: laneProject, taskId: named, assistantId: wanted, kind, rowToken });
            const blocked = cutRefusalFor({ lane, cap, container });
            if (blocked) checks.push(blocked);
            for (const reading of [lane, cap, container]) if (reading && reading !== blocked) checks.push(reading);
          }
        }
      }
    }
    let found = null;
    let treeState = null;
    // WHICH SOURCE ANSWERED THE TREE'S LIVENESS QUESTION, and what it found (queue row 1265). Null for a check that
    // named no tree; `{tree, source, found}` otherwise, where `source` is one of lib/spawn-check.js's HOLDER_SOURCE
    // words. It is served beside `treeState` so a caller (and a test) can read the answer without parsing a sentence.
    let liveness = null;
    if (where) {
      const at = normPath(where);
      found = (this.getRows() || []).find((r) => normPath(r.path) === at) || null;
      const target = this.resolveProject(project) || this.resolveProject(where) || null;
      const mainBranch = target?.mainBranch || "main";
      const [holder] = liveJobsInTree(this.jobs.list(), where);
      const run = holder ? await askRun(holder) : null;
      // THE SECOND SOURCE, ASKED ONLY WHEN THE JOB STORE SAYS FREE (queue row 1265). A card can be gone while its run
      // is not, and on 2026-12-18 the pre-flight answered from the store alone: the store had no record, so the tree
      // read free, and a second worker was let into a tree the gateway was still executing a run in. The ledger names
      // the runs this panel posted, and each entry that names this tree is put to the runs API here. Read-only: the
      // entries the gateway has ended are REPORTED as stale, and the cut (or the boot sweep) is what releases them.
      let heldRun = null;
      let staleRun = null;
      if (!holder && typeof this.jobs?.heldRunState === "function") {
        try {
          const states = await this.jobs.heldRunState(where);
          const live = (states || []).find((s) => s && s.ended !== true) || null;
          heldRun = live;
          staleRun = live ? null : (states || [])[0] || null;
        } catch {
          heldRun = null;
          staleRun = null;
        }
      }
      // THE TREE ITSELF, MEASURED. Not the board's scanned row: that row can be minutes old, silent about a file
      // written a second ago, or absent for a tree the scan has not reached - and a SPAWN IN naming such a tree is
      // exactly the line that used to answer ok and then be refused at the cut. This is the same measurement
      // `jobs.create` refuses on (`treeFitness`), so `ok` here is the cut's own answer, and the counts ride on the
      // answer even when the cut allows the tree. `read: false` (a directory git cannot answer for) falls back to
      // the scanned row below rather than reporting a dirty tree as clean.
      let measured = null;
      if (typeof this.jobs?.treeFitness === "function") {
        try {
          measured = await this.jobs.treeFitness(where, { mainBranch });
        } catch {
          measured = null;
        }
      }
      const facts = measured?.read ? measured : null;
      // The project's own CHECKOUT is the tree the reader works in: the cut skips the fitness refusal there
      // (lib/jobs.js `baseCheckout`), so this route must skip it too or the pre-flight would refuse a line the cut
      // accepts. Its counts still travel in `treeState`.
      const isBaseCheckout = Boolean(target?.path) && normPath(target.path) === at;
      const scanned = found && unfinishedTree(found, { project: target, mainBranch }) ? found : null;
      const branchNow = facts?.branch || scanned?.branch || found?.branch || null;
      // AN IMPLEMENTATION RUN DOES NOT STAND IN THE REPOSITORY ROOT (queue row 1799). The cut refuses it
      // (lib/features/spawn.js, over this module's `rootTreeRefusal`), so the pre-flight must answer with the same
      // sentence: a line that names the project's own checkout and the word implementation answered ok here and was
      // refused a beat later, which is the drift this route exists to make impossible.
      if (isBaseCheckout) {
        const rootTree = rootTreeRefusal({
          tree: where,
          project: target?.name || String(project ?? "").trim() || "",
          projectPath: target?.path || "",
          kind,
          branch: branchNow,
        });
        if (rootTree) checks.push(rootTree);
      }
      const aheadNow = facts ? Number(facts.ahead) : scanned ? Number(scanned.ahead) : null;
      const dirtyNow = facts ? Number(facts.dirty) : scanned ? Number(scanned.dirty || 0) + Number(scanned.untracked || 0) : null;
      treeState = {
        path: where,
        branch: branchNow,
        ahead: Number.isFinite(aheadNow) ? aheadNow : null,
        dirty: Number.isFinite(dirtyNow) ? dirtyNow : null,
        files: Array.isArray(facts?.files) ? facts.files : null,
        behind: facts ? facts.behind : null,
        mainRef: facts?.mainRef || null,
        read: Boolean(facts),
        source: facts ? "git" : scanned ? "board row" : "unmeasured",
        baseCheckout: isBaseCheckout,
        holder: holder
          ? { id: holder.id, thread: holder.thread, status: holder.status, runId: holder.runId || null, dead: runVerdict(run).dead, source: HOLDER_SOURCE_JOB_STORE, judgedBy: JUDGED_BY_JOB_STORE }
          : heldRun
            ? { id: heldRun.entry.jobId || null, thread: heldRun.entry.thread || null, status: heldRun.status, runId: heldRun.entry.runId, dead: false, source: HOLDER_SOURCE_RUNS_API, judgedBy: heldRun.judgedBy || null }
            : null,
      };
      // THE LIVENESS BLOCK: which source answered, and what it found. When the store answered, the found facts are
      // the card's own; when it did not, they are the ledger entry's and the runs API's status for it. A stale entry
      // (the gateway has ended the run) is reported as found too, with `ended: true`, so "the tree is free and here
      // is why" is as readable as a refusal is.
      liveness = holder
        ? {
            tree: where,
            source: HOLDER_SOURCE_JOB_STORE,
            found: { job: holder.id || null, runId: holder.runId || null, thread: holder.thread || null, status: holder.status || null, ended: false, judgedBy: JUDGED_BY_JOB_STORE },
          }
        : heldRun || staleRun
          ? {
              tree: where,
              source: HOLDER_SOURCE_RUNS_API,
              found: {
                job: (heldRun || staleRun).entry.jobId || null,
                runId: (heldRun || staleRun).entry.runId,
                thread: (heldRun || staleRun).entry.thread || null,
                branch: (heldRun || staleRun).entry.branch || null,
                status: (heldRun || staleRun).status,
                // WHICH FIELD JUDGED IT (queue row 1329): the runs API's status, the job store's own record, or a
                // read that got no answer. The refusal repeats it, so a reader is never left to guess between them.
                judgedBy: (heldRun || staleRun).judgedBy || null,
                read: (heldRun || staleRun).run?.read === true,
                gone: (heldRun || staleRun).run?.gone === true,
                ended: Boolean((heldRun || staleRun).ended),
                entryAt: (heldRun || staleRun).entry.at || null,
                jobStore: (heldRun || staleRun).store ? (heldRun || staleRun).store.status || "no status" : "no live record",
                jobStoreEndedAt: (heldRun || staleRun).store?.endedAt || null,
              },
            }
          : { tree: where, source: null, found: { jobStore: "no live record", runsApi: "no ledger entry names this tree", ended: true } };
      // CASE 1, DISRUPTION RECOVERY: a live card is a refusal unless the runs API says its run is DEAD, and a card
      // with no run id cannot be proved dead, so it keeps the same refusal the cut throws.
      const hold = reissueRefusal({ tree: where, holder: holder || null, run });
      if (hold) checks.push(hold);
      // CASE 1b, A RUN THE JOB STORE LOST (queue row 1265): no card holds this tree, and the ledger names a run the
      // runs API says is still executing. This is the refusal the 2026-12-18 defect earned and never got.
      else if (heldRun) checks.push(heldRunTreeRefusal({ tree: where, entry: heldRun.entry, run: heldRun.run, store: heldRun.store, verdict: heldRun }));
      // ...and the same entry with an ENDED answer is a NOTE, not a refusal: the tree is free, and the sentence says
      // which source AND WHICH FIELD said so (queue row 1329 - the job store's own record or the gateway's answer),
      // because a reader told only "the tree is free" cannot tell which read to trust next time.
      else if (staleRun)
        checks.push({
          check: CHECK_HOLD,
          code: "tree_run_ended",
          allowed: true,
          judgedBy: staleRun.judgedBy || null,
          reason: `the job store has no live record of this tree, and the run ledger's entry for run ${staleRun.entry.runId} is stale: ${staleRun.why} (judged ended by the ${staleRun.judgedBy || "recorded answer"} field), so the tree is free`,
          remedy: "write the SPAWN IN as it is; the stale ledger entry is released on the cut's next read (and at boot), so nothing here holds the tree",
        });
      else if (holder) {
        checks.push({
          check: CHECK_HOLD,
          code: "tree_reissue",
          allowed: true,
          reason: `${runVerdict(run).why}, so this tree may be re-issued: the new agent goes in the SAME tree and its brief is told work already exists there from a previous run and must be read before anything is overwritten`,
          remedy: "write the SPAWN IN as it is - there is no clean-tree step, and the previous run's files and commits stay",
        });
      }
      // CASE 3, NOT REUSE: a landed or finished tree. Refused by name when the line carries a queue row, warned by
      // name when it does not, so an unrelated new row can never be cut into a tree that already landed. GIT'S OWN
      // ANSWER TRAVELS WITH IT (queue row 952): the scanned row can read NO COMMITS with no dirt while the tree holds
      // seven modified files, and a dirty tree with nothing committed is a RESUME, not a finished tree. `facts` is the
      // same measurement this route reports in `treeState`, so the split and the counts cannot disagree with it.
      const landed = landedTreeCut({ row: found, measured: facts, taskId: named, mainBranch, projectPath: target?.path || null });
      if (landed.refusal) checks.push(landed.refusal);
      else if (landed.note) {
        checks.push({
          check: CHECK_LANDED,
          code: "tree_landed",
          allowed: true,
          reason: landed.note,
          remedy: `leave the finished tree alone; a new row cuts a FRESH tree from ${mainBranch} at current HEAD`,
        });
      }
      // CASE 2, STAGE PING-PONG: the reviewer's tree of a coder/reviewer pair. Two trees on one lineage, neither the
      // other's duplicate, and the round's anchor is said on the answer rather than inferred by the author.
      const pair = found ? stagePairFor({ row: found, rows: this.getRows() || [] }) : null;
      if (pair?.pair) {
        checks.push({
          check: CHECK_STAGE,
          code: "stage_review",
          allowed: true,
          reason: stagePairNote(pair),
          remedy: `nothing to do: the reviewer's round cuts a per-round branch anchored at ${pair.anchor}, so the coder's branch and the reviewer's tree are the two stages rather than two attempts`,
        });
      }
      // A STANDING TREE KEEPS THE KIND IT WAS CUT WITH (queue row 1764). The cut states this in
      // lib/features/spawn.js and the pre-flight used to state it in `spawnLineCheck` as a near-copy; both now read
      // `treeKindRefusal`, chosen by `cutRefusalFor`, so the SPAWN IN meets one sentence whichever door it comes
      // through. The word compared is the LINE's; a line that states none is left to the tree's own record.
      let recordedKind = "";
      try {
        recordedKind = String(this.jobs?.treeKindFor?.({ tree: where, branch: branchNow })?.kind || "").trim();
      } catch {
        recordedKind = ""; // a book that cannot answer states no kind, and this check never guesses one
      }
      const kindCheck = cutRefusalFor({ kind: treeKindRefusal({ recorded: recordedKind, stated: kind }) });
      if (kindCheck) checks.push(kindCheck);
      // THE FITNESS: the ONE fact `jobs.create` still refuses on (`tree_unfit`, built by the same
      // `treeFitnessRefusal`): a base main has left far behind. A dirty working tree is NOT a refusal (queue row 989):
      // the files are a WARNING that names them, the answer stays ok, and the cut starts the worker there with a brief
      // that says to read what it finds. Asked here from the same measurement, so spawn-check cannot answer ok for a
      // tree the cut refuses a beat later.
      let fitness = null;
      if (facts && !isBaseCheckout) {
        fitness = treeFitnessRefusal({
          path: where,
          branch: branchNow,
          dirty: facts.dirty,
          behind: facts.behind,
          ahead: facts.ahead,
          main: mainBranch,
          mainRef: facts.mainRef,
        });
        if (fitness) checks.push(fitness);
      }
      // THE DIRTY WARNING, with the files named (queue row 989). It rides as a NOTE (`allowed: true`), so `ok` stays
      // true and the author reads what the worker would stand in rather than being stopped by it. A live run in the
      // tree is the refusal above (`reissueRefusal`/`heldTreeRefusal`), never this.
      if (facts && !isBaseCheckout && Number(facts.dirty) > 0) {
        const warning = dirtyTreeWarning({ path: where, dirty: facts.dirty, files: facts.files });
        if (warning) checks.push(warning);
      }
      // The tree holds work of its own. Not a refusal - the cut allows it, and the reuse rule may pick it on purpose -
      // but reported with its branch and the exact counts, so the author sees what a worker would stand in BEFORE the
      // line. Measured git facts first; the scanned row is the fallback only when git could not answer, and
      // `unfinishedTree` is the cut's own reading of "this tree holds work", so a landed branch is never called work.
      // The dirty count is not repeated here when git already named the files above.
      if (!fitness && !isBaseCheckout && Number.isFinite(aheadNow) && (Number(aheadNow) > 0 || Number(dirtyNow) > 0)) {
        const work = heldTreeWork({
          path: where,
          branch: branchNow,
          commits: Number(aheadNow) || 0,
          dirty: facts ? 0 : Number(dirtyNow) || 0,
          mainBranch,
        });
        if (work) checks.push(work);
      }
    }
    // A REFUSAL is every check that is not marked as a NOTE (`allowed: true`): the tree that still holds work, a
    // dead run the cut re-issues into, a landed tree with no row, a stage pair, and an overlap a person explicitly
    // allowed. Those ride in reason/remedy with `ok` left true, because the cut accepts them; the refusal is chosen
    // first so the obstacle wins over the note when both are present.
    //
    // THE MARKER, NOT A CODE LIST (queue row 727). This used to compare the check against CHECK_WORK by name, which
    // made one specific note a special case and left every future note to remember the same exception; a clean tree
    // that carries unlanded commits is a FACT a turnover landing stands on, and it must never be the obstacle that
    // stops a cut on its own container. `heldTreeWork` now carries `allowed: true` like every other note, so this
    // classifier answers from the marker alone - an unlanded commit count cannot refuse, and cannot drift back into
    // refusing through a code comparison somebody forgot to extend.
    const isRefusal = (c) => c.allowed !== true;
    const refusal = checks.find(isRefusal) || null;
    const note = checks.find((c) => !isRefusal(c)) || null;
    return {
      ok: !refusal,
      reason: refusal ? refusal.reason : note ? note.reason : null,
      remedy: refusal ? refusal.remedy : note ? note.remedy : null,
      checks,
      // The measured facts a caller can quote without parsing a sentence: commits the tree holds that main does not
      // (`ahead`), uncommitted files (`dirty`), how far behind its base it is (`behind`), and the live run holding it.
      // `source` says which read produced them - a git measurement, the board's scanned row, or nothing.
      treeState,
      // WHICH SOURCE ANSWERED THE TREE'S LIVENESS QUESTION, and what it found (queue row 1265): `{tree, source, found}`
      // with `source` the job store, the runs API, or null when neither had anything to say. Beside `treeState` rather
      // than inside it, because the two answer different questions - what the tree HOLDS, and who says a run is in it.
      liveness,
    };
  }

  /**
   * THE LINE, DRY-RUN: what the cut would say about THIS SPAWN line, without cutting anything.
   *
   * The reader asked for it after a night of refused SPAWN lines (queue row 933). Every one of those refusals was
   * knowable before the line was written, and every one arrived after: a missing KIND, a BUDGET token read as a
   * project, a ROW whose tree a live run held, a SPAWN IN on a dirty tree, a ROW that had finished. The pre-flight
   * route could answer a task id and a tree, but not the LINE - so a writer could not test the thing it was about to
   * write.
   *
   * THE ANSWER IS THE CUT'S OWN, by construction:
   *
   *   line      lib/spawn-line.js `readSpawnLine`, which calls the harvest's `parseActions` and carries its `unparsed`
   *             sentence - the one the journal records.
   *   spec      `spawnSpecFromAction`, the same mapping the harvest spreads into the cut.
   *   kind, budget, phrase, two rows
   *             `spawnSpecPrep`, the method `startSpawn` throws from.
   *   row, lane, project, campaign, caps
   *             `cutForRow` with `dryRun: true`: the same checks in the same order, returning the refusal instead of
   *             journalling, carding and stamping it.
   *   reuse     `reuseDecision` over `measureKeyTrees`, the functions lib/features/spawn.js cuts with.
   *   IN tree   `resolveExistingTarget` plus `spawnCheck` - the resolver and the held/fit/landed checks the cut uses.
   *   FROM ref  `jobs.namedStartRefOf`, the resolver the cut refuses a bad parent with.
   *
   * WHAT IT DOES NOT ANSWER, deliberately: whether the gateway is up, whether the disk can make the tree, and whether
   * a run posts. Those are the world's answers at the cut, not the line's, and a dry run that probed them would be
   * promising a fact about a moment that has not arrived. Everything the cut decides from the LINE and the BOARD is
   * answered here.
   *
   * READ ONLY: it starts nothing, writes nothing, cuts nothing. No journal line, no card, no receipt, no job.
   *
   * @returns {Promise<{ok:boolean, reason:string|null, remedy:string|null, checks:Array, line:object, spec:object, treeState:object|null}>}
   */
  async spawnLineCheck({ line = "", assistantId = null } = {}) {
    const who = String(assistantId || "").trim() || PRIMARY_ASSISTANT;
    const read = readSpawnLine(line);
    const noteOf = (refusal) => ({
      check: refusal.check || CHECK_TREE,
      code: refusal.code || "refused",
      reason: refusal.reason,
      remedy: refusal.remedy || "",
    });
    const answer = (refusal, { checks = [], treeState = null, liveness = null, spec = null } = {}) => ({
      ok: !refusal,
      code: refusal ? refusal.code || null : null,
      reason: refusal ? refusal.reason : null,
      remedy: refusal ? refusal.remedy || "" : null,
      checks: refusal ? [noteOf(refusal), ...rowNotes, ...checks] : [...rowNotes, ...checks],
      line: read.line,
      spec,
      treeState,
      // The same block `spawnCheck` serves (queue row 1265): which source answered about the tree, and what it found.
      liveness,
    });
    if (!read.ok) {
      return {
        ok: false,
        code: read.code,
        reason: read.reason,
        remedy: read.remedy,
        checks: [{ check: read.check, code: read.code, reason: read.reason, remedy: read.remedy }],
        line: read.line,
        spec: null,
        treeState: null,
      };
    }
    const spec = read.spec;
    spec.assistantId = who;
    // THE NOTES A LINE EARNS BEFORE ANY CHECK (queue row 1201): the prose row it names, and what the cut will do with
    // it. `answer` prepends them to every reply, so a refusal later in the line still says which row the cut would
    // have linked and why.
    const rowNotes = [];
    if (!(Number(spec.taskId) > 0) && !(Number(spec.rowId) > 0)) {
      const prose = await this.proseRowFor(who, spec.prompt);
      if (prose.id) {
        spec.rowId = prose.id;
        spec.rowSource = "prose";
        rowNotes.push({
          check: CHECK_ROW,
          code: "row-prose",
          allowed: true,
          reason: `the brief names row #${prose.id}, so the cut links it at the same moment it cuts - no campaign key, and the row's tree does not re-point the cut`,
          remedy: "the line is accepted; write `ROW <id>` instead when the row's recorded tree should be preferred, or `#<id>` to file the cut under the row's key",
        });
      } else if (prose.ids.length) {
        rowNotes.push({
          check: CHECK_ROW,
          code: "row-orphan",
          allowed: true,
          reason: `the brief names ${prose.ids.map((id) => `#${id}`).join(", ")}, and the cut would start with NO row linked: ${prose.why}`,
          remedy: "the line is accepted; name the row with `ROW <id>` when it must be linked, and the orphan is recorded against the run either way",
        });
      }
    }
    const summary = () => ({
      form: read.line.form,
      target: spec.target,
      existing: spec.existing === true,
      from: spec.from || null,
      kind: spec.kind || null,
      phrase: spec.phrase || null,
      budget: Number(spec.budget) > 0 ? Number(spec.budget) : null,
      taskId: Number(spec.taskId) > 0 ? Number(spec.taskId) : null,
      rowId: Number(spec.rowId) > 0 ? Number(spec.rowId) : null,
      rowSource: spec.rowSource || null,
      ephemeral: spec.ephemeral === true,
      project: spec.project || null,
    });

    // 1. THE LINE'S OWN GATES - the method `startSpawn` throws from.
    const prep = this.spawnSpecPrep(spec, { who });
    if (prep.refusal) return answer(prep.refusal, { spec: summary() });

    // 2. A TREE THAT ALREADY STANDS IS RESOLVED THE WAY THE CUT RESOLVES IT (a path, a worktree directory name or a
    //    branch), because the row check below names the tree it would start in.
    //
    //    THE CONTRADICTION COMES FIRST (queue row 1052). `SPAWN IN <tree> FROM <ref>` is refused by the cut before it
    //    looks at the tree at all ("SPAWN IN starts in a tree that already exists, so it cannot be cut from ..."), and
    //    the dry run used to answer the missing path instead - two sentences for one line, and the wrong one first.
    //    The order here is the cut's order now: the line's own contradiction, then the tree.
    if (spec.existing && spec.from) {
      return answer(
        {
          check: CHECK_TREE,
          code: "from-in",
          reason: `SPAWN IN starts in a tree that already exists, so it cannot be cut from ${spec.from}`,
          remedy: "drop `FROM <parent ref>` - an existing tree keeps the parent it was cut with - or write the line as a fresh SPAWN",
        },
        { spec: summary() },
      );
    }
    let resolved = null;
    if (spec.existing) {
      const hint = this.resolveProject(spec.target);
      resolved = await resolveExistingTarget({ target: spec.target, project: hint, projects: this.getProjects() || [] });
      if (!resolved.ok) {
        return answer(
          { check: CHECK_TREE, code: resolved.reason || "tree-unresolved", reason: resolved.error, remedy: RESOLVE_REMEDY },
          { spec: summary() },
        );
      }
      spec.target = resolved.path;
    }

    // 3. THE PROJECT. A fresh cut needs one; a SPAWN IN may stand in a project the line never named.
    const project = this.resolveProject(spec.existing ? resolved?.project || spec.target : spec.project || spec.target);
    if (!spec.existing) {
      if (!project) {
        return answer({ check: CHECK_TREE, code: "project-unknown", reason: `unknown project: ${spec.target}`, remedy: PROJECT_REMEDY }, { spec: summary() });
      }
      spec.project = project.name;
    }

    // 4. `FROM` on a line that CUTS: the ref is resolved here so a typo is the dry run's answer, never a failed run.
    //    (The `FROM` on a SPAWN IN was answered in step 2, before the tree was resolved - the cut's own order.)
    if (!spec.existing && spec.from) {
      if (typeof this.jobs?.namedStartRefOf !== "function") {
        // No resolver wired (a fixture): the cut would ask the same function, so there is nothing to promise here.
      } else {
        try {
          await this.jobs.namedStartRefOf(project.path, spec.from);
        } catch (e) {
          return answer(
            {
              check: CHECK_TREE,
              code: e?.code || "from-missing",
              reason: String(e?.message || e),
              remedy: "name a branch, a tag or a remote ref that exists in the project's repo (see `git branch -a`), or leave FROM off and cut from the checkout's branch",
            },
            { spec: summary() },
          );
        }
      }
    }

    // 5. THE ROW, THE LANE, THE PROJECT AND THE CAPS - `cutForRow`'s own checks, in its own order, writing nothing.
    const what = spawnWhatOf(spec, { taskId: prep.taskId, rowTokenId: prep.rowTokenId });
    if (prep.linkedId) {
      const cut = await this.cutForRow(who, prep.linkedId, spec, {
        what,
        campaign: Boolean(prep.taskId),
        rowToken: Boolean(prep.rowTokenId),
        dryRun: true,
      });
      if (cut.refusal) return answer(cut.refusal, { spec: summary() });
    } else if (!spec.existing) {
      // A KEYLESS CUT MEETS THE SAME LANE AND CAPS as a row-carrying one (queue row 1051): the cut now asks
      // `cutObstacleCheck` on that branch too, so the dry run must not answer ok for a line the cut refuses by name.
      const obstacle = await this.cutObstacleCheck(spec);
      if (obstacle && obstacle.allowed !== true) return answer({ ...obstacle, reason: sentenceOf(obstacle) }, { spec: summary() });
    }

    // 6. THE REUSE RULE, for a fresh cut with no parent named: the tree the ROW or the PHRASE already names. The
    //    decision and its fitness sentence are lib/spawn-reuse.js's own - the same functions the spawner throws from.
    const notes = [];
    if (!spec.existing && project && !spec.from) {
      const rows = typeof this.getRows === "function" ? this.getRows() || [] : [];
      const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
      const mainBranch = project.mainBranch || "main";
      // A prose row is a link and never a tree preference (queue row 1201) - see lib/features/spawn.js.
      const taskRow = spec.taskRow && spec.rowSource !== "prose" ? spec.taskRow : null;
      const fit = await measureKeyTrees({ jobs: this.jobs, paths: reuseKeyPaths({ phrase: spec.phrase || "", row: taskRow, rows, jobs }), mainBranch });
      const decision = reuseDecision({
        task: spec.prompt,
        phrase: spec.phrase || "",
        row: taskRow,
        rows,
        jobs,
        project,
        mainBranch,
        unfit: (tree) => unfitSentence(fit.get(normPath(tree.path)), { tree, mainBranch }),
        // THE SAME MEASUREMENT'S COUNTS (queue row 1817): the decision's empty-tree rule reads `ahead` and `dirty`,
        // and the scanned row can be stale in exactly those two numbers. Handed in, so a tree that holds work is
        // never cut over on a cheap read.
        measured: (treePath) => fit.get(normPath(treePath)),
      });
      if (decision.refusal) return answer({ ...decision.refusal, reason: sentenceOf(decision.refusal) }, { spec: summary() });
      if (decision.reuse) {
        // The cut would start in that tree instead of making a second one. Said as a NOTE, because it is what the
        // cut would accept - and the checks below then measure the tree it would actually use.
        spec.existing = true;
        spec.target = decision.reuse.path;
        notes.push({ check: CHECK_REUSE, code: "reuse", allowed: true, reason: decision.note || `reused ${decision.reuse.path}`, remedy: "the line is accepted; it starts in that tree instead of cutting a second one" });
      } else if ((decision.phrase || null) !== (spec.phrase || null) || (Array.isArray(decision.left) && decision.left.some((t) => t?.kind === "empty"))) {
        // THE HAND-OFF, dry-run as the cut would take it: the row's own tree cannot take the job and the phrase it
        // would have been named with is the spent family of that tree, so the fresh cut is named from the row's
        // title. Reported as a NOTE (allowed), and `spec.phrase` is what the summary below prints.
        //
        // A ROW WHOSE TREE WAS LEFT IS TOLD WHY, EVEN WHEN THE PHRASE IS UNCHANGED (queue row 1817): the fresh cut the
        // cut actually makes carries `decision.note` on its card, and a writer who asked first is owed the same
        // sentence - "row #N's tree ... cannot take the job (it holds no commit of its own ...), so a fresh tree is cut
        // beside it" - instead of a bare `ok` and a tree the line never named.
        spec.phrase = decision.phrase || null;
        notes.push({
          check: CHECK_REUSE,
          code: "reuse_fresh",
          allowed: true,
          reason: decision.note || "a fresh tree is cut",
          remedy:
            decision.phrase === null || decision.phrase === undefined
              ? "the line is accepted; a fresh tree is cut, named from the row's own title"
              : "the line is accepted; a fresh tree is cut under the phrase the line spelled",
        });
      }
    }

    // 6b. THE CUT'S OWN PLAN, `planCut` - the predicate the spawner runs inside `makeWorktree`, which the dry run never
    //     asked, so `ok: true` could mean the cut refuses an implementation at the root a beat later (queue row 1051).
    //     Asked in the cut's own order: AFTER the reuse decision (a reused tree is not cut at all, so planCut is not
    //     asked for it) and BEFORE the standing-tree checks. The function is the cut's own `jobs.cutPlanFor`, so the
    //     two sides cannot hold two opinions of what "at the root" is.
    if (!spec.existing && project && typeof this.jobs?.cutPlanFor === "function") {
      let plan = null;
      try {
        plan = await this.jobs.cutPlanFor({
          repoDir: project.path,
          project: project.name,
          from: spec.from,
          turnoverKey: prep.linkedId ? turnoverRowKey(prep.linkedId, who) : "",
          mainBranch: project.mainBranch || "main",
          kind: spec.kind,
          brief: spec.prompt,
        });
      } catch (e) {
        // The plan resolves its parent in the repo, and a ref that vanished between step 4 and here is the same
        // refusal step 4 would have given: reported as the cut's own sentence, never thrown out of a dry run.
        return answer(
          { check: CHECK_TREE, code: e?.code || "from-missing", reason: String(e?.message || e), remedy: e?.remedy || "" },
          { checks: notes, spec: summary() },
        );
      }
      if (plan && plan.ok === false) {
        return answer(
          { check: CHECK_TREE, code: plan.refusal.code, reason: plan.refusal.message, remedy: plan.refusal.remedy },
          { checks: notes, spec: summary() },
        );
      }
    }

    // 7. THE TREE IT WOULD STAND IN, when there is one: the held-run, fitness and landed checks `spawnCheck` answers,
    //    plus the tree's recorded kind - the spawner refuses a word that disagrees with it.
    let treeState = null;
    let treeLiveness = null;
    let treeChecks = [];
    if (spec.existing) {
      const out = await this.spawnCheck({
        assistantId: who,
        taskId: prep.linkedId || null,
        project: project?.name || resolved?.project || null,
        tree: spec.target,
        rowToken: Boolean(prep.rowTokenId),
        // THE WORD THE LINE STATED, so the pre-flight refuses a standing root tree for `KIND implementation` with the
        // cut's own sentence (queue row 1799). A line that states none leaves the check unanswered here, exactly as
        // the cut leaves it to the tree's own record.
        kind: spec.kind || null,
      });
      treeState = out.treeState || null;
      treeLiveness = out.liveness || null;
      if (!out.ok) return answer(out.checks.find((c) => c.allowed !== true) || { reason: out.reason, remedy: out.remedy }, { checks: notes, treeState, liveness: treeLiveness, spec: summary() });
      treeChecks = out.checks || [];
      // THE TREE'S RECORDED KIND IS ASKED BY `spawnCheck` NOW (queue row 1764): one function
      // (lib/spawn-check.js `treeKindRefusal`, through `cutRefusalFor`) words it for this dry run and for the SPAWN
      // IN's own cut, so a line cannot be refused two ways by two near-copies. `spawnCheck` was handed `kind` above.
    }
    return answer(null, { checks: [...notes, ...treeChecks], treeState, liveness: treeLiveness, spec: summary() });
  }

  /**
   * PARK the row a cut ASKED for, on the permission record the question was raised with (lib/turnover-ask.js).
   *
   * The park is a hold, not a sentence: `{kind: "permission", value: <record id>}` is testable, so the row leaves `parked`
   * on its own when the record stops being pending - a deny or an expiry returns it to `queued` with the record's own
   * reason, and an allow restarts it through `resumeRowAfterAsk`. The reason the reader reads names the record id AND the
   * card, because the id is what the permission tab and the popup are searched by and the title is what they see.
   *
   * A question that could not be raised at all parks with NO hold (the `manual` answer): nothing about it becomes false,
   * so the panel never releases it and a hand is what unsticks it. That is the honest shape for "the ask failed".
   *
   * @returns {{task: object}|null} the parked row, or null when this queue does not hold the id
   */
  parkSpawnForPermission(who, taskId, asked = {}, { project = null } = {}) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const card = String(asked?.requestId || "").trim();
    const branch = String(asked?.branch || "").trim();
    const policy = String(asked?.policy || "").trim() || "ask";
    const name = String(asked?.title || "").trim() || (branch ? `${project || "the project"}: new turnover branch ${branch}` : "a new turnover branch");
    // THE QUESTION'S OWN WORDS, when the ask carries them: a fresh-base question is not a turnover policy question,
    // and a row's reason that said "the project's turnover policy asks first" would describe a card the reader is not
    // looking at. `why` is that question's sentence; the turnover ask has none and keeps the policy wording.
    const askedWhy = String(asked?.why || "").trim();
    const freshBase = Array.isArray(asked?.choices) && asked.choices.includes("stash-ff");
    const reason = card
      ? freshBase
        ? `waiting on permission ${card} (${name}) - ${askedWhy}. Answer that card: ${String(asked.choices.join(", "))}; the row restarts when it is answered.`
        : `waiting on permission ${card} (${name}) - the project's turnover policy (${policy}) asks first. Answer that card: allow cuts the feature's container and this row's tree and starts the worker, a deny brings the row back here.`
      : freshBase
        ? `waiting on the fresh-base question (${askedWhy}) - the question could not be raised on a card, so a hand has to answer it`
        : `waiting on the turnover question - the project's turnover policy (${policy}) asks first and the question could not be raised on a card, so a hand has to answer it`;
    const moved = setTaskState(out.tasks, id, "parked", {
      by: "panel",
      reason,
      at: new Date(this.nowMs()),
      hold: card ? { kind: "permission", value: card } : null,
      permissionStatus: (key) => (typeof this.permissionStatus === "function" ? this.permissionStatus(key) : null),
    });
    if (!moved) return null;
    try {
      this.writeQueue(file, moved.tasks, out.nextId);
    } catch (err) {
      this.onLog(`assistant: could not park #${id} on ${card || "the turnover question"} (${reasonOf(err)})`);
      this.journalAdd("spawn-parked", null, `#${id} could not be parked on ${card || "the turnover question"}: ${reasonOf(err)} - the row still reads as it did and nothing was cut`);
      return null;
    }
    this.journalAdd("queue", rec.threadId, `#${id} ${clip(moved.task.title, 90)} - parked${card ? ` on permission ${card}` : ""}: the cut asked before anything was cut`);
    this.emit();
    return moved;
  }

  /**
   * The write a SPAWN owes the row it named, made at the cut: thread, worktree, project, running and startedAt in ONE record
   * and one file write, so the row never needs the follow-up `edit` + `state` pair an assistant used to have to
   * remember - and often did not, which left a live worker under a row reading `queued`. A spawner that came back
   * with no thread is not linked: a `running` row with no thread is the phantom the queue's own STALE flag exists to
   * name, and this write would be inventing it.
   */
  linkSpawnTask(who, taskId, job, { project = null, cut = null, kind = null, via = null, at = new Date(this.nowMs()) } = {}) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const thread = String(job?.thread || "").trim();
    if (!thread) {
      this.journalAdd("spawn-queue-unlinked", null, `#${id}: the run came back with no thread, so its queue row was left as it was — there is nothing to link it to`);
      return null;
    }
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const tree = String(jobTreePath(job) || "");
    // Which project the row is about, written at the same moment as the tree: the spawn spec resolved it before
    // anything was cut (`spec.project`, from `SPAWN #12 <project>`), a real spawner also stamps the job, and a
    // `SPAWN IN <tree>` names neither — for that one the tree itself is the answer, resolved against the registry.
    const name =
      String(job?.project || job?.origin?.project || project || "").trim() ||
      String(this.resolveProject(tree)?.name || "").trim() ||
      "";
    const linked = linkTaskRun(out.tasks, id, {
      thread,
      worktree: tree || null,
      project: name || null,
      // THE REPOSITORY THE CUT MADE ITS TREE FROM, read from the tree's own origin in the write that already knows the
      // tree (queue row 1812). It is what makes a bare `reviewPr` number resolvable and a keyed receipt findable when
      // the tree is later settled or reaped: the project's NAME is not its remote, and no reader can re-derive this.
      repo: tree ? repoKeyOfTree(tree) : null,
      runId: runIdOfJob(job),
      cut: cut || null,
      kind: kind || null,
      branch: String(job?.branch || "").trim() || null,
      via,
      at,
    });
    if (!linked) {
      this.journalAdd("spawn-queue-unlinked", thread, `#${id} is no longer in ${rec.name}'s queue — the worker started, but there is no row left to link`);
      return null;
    }
    // The stage run learns its thread and job at the LINK, which is the first moment the panel knows them (§2.2). The
    // ledger entry is the one the driver created when it asked for the start; filling it in is part of the same record
    // and the same write, so a restart between the start and the link still names the attempt.
    const queuedRun = linked.task.pipelineRun;
    const stamped = queuedRun && queuedRun.stage ? settleStageRun(linked.task, { thread, job: job?.id || null }) : linked.task;
    const written = linked.tasks.map((t) => (Number(t.id) === id ? stamped : t));
    try {
      this.writeQueue(file, written, out.nextId);
    } catch (err) {
      this.journalAdd("spawn-queue-unlinked", thread, `#${id} could not be linked to ${thread}: ${reasonOf(err)} — the worker is running and the row still reads as it did`);
      this.onLog(`assistant: could not link queue task #${id} to ${thread} (${reasonOf(err)})`);
      return null;
    }
    this.journalAdd("queue", rec.threadId, `#${id} ${clip(linked.task.title, 90)} — linked to ${thread} in ${tree || "(no tree)"} by the SPAWN that cut it`);
    // THE MAP IS WRITTEN AT THE CUT (Phase 1, R3's first step). A wave lives inside exactly one initiative
    // (lib/waves.js `create` refuses a record with none), so a row that names a wave already names an initiative
    // indirectly - the cut is where the panel knows the new tree, and the wave store is where it reads the piece of
    // work. The store method is the route's own (`move`), so the attach records the actor and one history entry
    // exactly as a reader's press does, and a second link in the same tree adds nothing (`changed: false`).
    // A REFUSAL NEVER ROLLS THE CUT BACK: the tree exists and the row is linked, and the journal says what the map
    // did not take - the row's word is never a claim it cannot keep.
    this.fileCutOnWaveInitiative(who, linked.task, tree);
    // THE CUT IS THE HOLD. The row's stage now has a run, and the panel's own book is where that is written down: the
    // tree's pipeline record carries `{kind: "run", stage, job, thread}`, so the row's condition is durable rather than
    // inferred, the timer reads the settle and advances the stage, and a second owner (the driver's own pass) can see
    // the row is held. Best-effort: a book that refuses is a row without a hold and a log line, never a lost link.
    const heldRun = stamped && isObject(stamped.pipelineRun) ? stamped.pipelineRun : null;
    if (heldRun && String(heldRun.stage || "").trim()) {
      try {
        this.jobs?.holdPipelineStageRun?.({
          tree: tree || null,
          pipeline: heldRun.pipeline || null,
          stage: heldRun.stage,
          visit: heldRun.visits ? heldRun.visits[heldRun.stage] : null,
          thread,
          job: job?.id || null,
          branch: job?.branch || null,
          at: new Date(this.nowMs()).toISOString(),
        });
      } catch (e) {
        this.onLog(`assistant: could not hold #${id} on ${heldRun.stage} in the wait book (${reasonOf(e)})`);
      }
    }
    this.emit();
    return linked.task;
  }

  /**
   * File a just-linked tree on the initiative its row's wave already belongs to, and record the row's ASSISTANT there
   * (Phase 1 of the initiative drive, R3's first resolution step - no INITIATIVE token, no claim on the row, no
   * policy; the second half is queue row 994).
   *
   * THE WAVE IS THE SOURCE. A wave record lives inside one initiative (`lib/waves.js` `create` refuses one without
   * an `initiativeId`), so the row's own `waveId` names the piece of work without a second field anywhere. A row that
   * names no wave, a wave id the store no longer holds, or a panel with no initiative store files nothing and says
   * nothing: those are all honest absences, not failures.
   *
   * BOTH HALVES OF THE FILING, ONE CALL. The tree is attached when the row has one (the cut always does; a queue row
   * need not), and the owner assistant is recorded on the initiative whether or not it does. A row with no tree is
   * therefore a legal filing of an assistant alone, which is what the card's Assistants section lists.
   *
   * THE WRITE IS THE ROUTE'S OWN METHOD. `initiatives.move` is what POST /api/initiatives/move resumes, so this path
   * records the assistant as the actor and one `attach` history entry exactly as a reader's press does - a private
   * write here would be a second writer that records nothing (`lib/jobs.js` says a tree is attached by named actors,
   * and this is one). It is idempotent: a pair already recorded answers `changed: false` and writes nothing.
   *
   * A REFUSAL NEVER ROLLS THE CUT BACK. The tree is on disk and the row is linked; what the map did not take is a
   * journal line naming the row, the initiative and the store's own sentence. That is the same shape a lane refusal
   * keeps, and it leaves a reader something to act on instead of a silently unfiled tree.
   *
   * @param {string} who the actor making the filing, recorded in the history
   * @param {object} task the queue row (its `waveId` names the initiative)
   * @param {string|null} tree the row's worktree, when it has one
   * @param {{assistant?: string, branch?: string}} options the owner assistant (defaults to `who`) and the branch
   * @returns {{ok: boolean, changed?: boolean, error?: string}|null} null when there was nothing to do
   */
  fileCutOnWaveInitiative(who, task, tree = null, { assistant = "", branch = "" } = {}) {
    const at = String(tree ?? task?.worktree ?? "").trim();
    const owner = String(assistant || who || "").trim();
    const waveId = String(task?.waveId || "").trim();
    if ((!at && !owner) || !waveId) return null;
    if (!this.waves || typeof this.waves.waveById !== "function") {
      this.journalAdd(
        "initiative-unlinked",
        null,
        `#${Number(task?.id) || "?"} names wave ${waveId}, but this panel has no wave store, so ${at || owner} was not filed on its initiative`,
      );
      return null;
    }
    let wave = null;
    try {
      wave = this.waves.waveById(waveId);
    } catch (err) {
      wave = null;
      this.journalAdd("initiative-unlinked", null, `#${Number(task?.id) || "?"}: the wave store could not be read for ${waveId} (${reasonOf(err)}), so ${at || owner} was not filed`);
      return null;
    }
    const initiative = String(wave?.initiativeId || "").trim();
    // A WAVE THE STORE DOES NOT HOLD promises no initiative: the card keeps its id (the queue writes it verbatim on
    // purpose) and the map is not guessed at, because a tree filed under the wrong piece of work is worse than an
    // unfiled one.
    if (!initiative) return null;
    if (!this.initiatives || typeof this.initiatives.move !== "function") {
      this.journalAdd(
        "initiative-unlinked",
        null,
        `#${Number(task?.id) || "?"} names wave ${waveId} in ${initiative}, but this panel has no initiative store, so ${at || owner} was not filed`,
      );
      return null;
    }
    // THE BRANCH, when the caller did not carry it: the board row behind the path is the live answer, and a row the
    // board has not scanned yet leaves it empty rather than inventing a name.
    let onBranch = String(branch || "").trim();
    if (at && !onBranch) {
      try {
        const rows = typeof this.getRows === "function" ? this.getRows() || [] : [];
        const found = rows.find((r) => normPath(r?.path) === normPath(at)) || null;
        onBranch = String(found?.branch || "");
      } catch {
        onBranch = "";
      }
    }
    let out = null;
    const row = Number(task?.id) || "?";
    const what = at ? `the tree ${at}` : `${owner}'s task (no worktree)`;
    const tier = this.initiativeTierOf();
    try {
      out = moveTreeWithTier({
        initiatives: this.initiatives,
        remoteWrites: this.remoteWrites,
        tier,
        tree: at,
        initiative,
        action: "add",
        by: who,
        assistants: owner ? [owner] : [],
        branch: onBranch,
        project: String(task?.project || "").trim() || String(this.resolveProject(at)?.name || ""),
        onChange: () => {},
        // THE ANSWER'S OWN RECORD. A yes moves the membership and the row stops saying the filing waits: it says the
        // answer filed it. The card is answered outside any turn, so this is the only moment the row can learn it.
        onResumed: () =>
          this.stampInitiativeAttach(who, task?.id, {
            state: "attached",
            initiative,
            requestId: out?.request?.id || null,
            at: new Date(this.nowMs()).toISOString(),
            by: String(who || "reader"),
          }),
        log: (line) => this.onLog(line),
      });
    } catch (err) {
      out = { ok: false, error: reasonOf(err) };
    }
    if (!out || out.ok !== true) {
      this.journalAdd(
        "initiative-unlinked",
        null,
        `#${row}: ${what} was not filed on ${initiative} from wave ${waveId}: ${out?.error || "the store refused without a sentence"} - the row stands and the work stays unfiled`,
      );
      return out || { ok: false, error: "the store refused without a sentence" };
    }
    // THE TIER SAID ASK (queue row 1198). The cut, the row and the receipt stand; the FILING waits in the dock, and
    // the row says so in its own record (`initiativeAttach`) instead of the panel writing the attach the reader's
    // setting just put to them. A deny or an expiry is read off the same permission record by the queue read, so the
    // row stops saying "waiting" without a second write.
    if (out.asked) {
      this.journalAdd(
        "initiative-asked",
        null,
        `#${row}: ${what} is filed on "${out.initiative?.title || initiative}" (${initiative}) from wave ${waveId} only when you answer ${out.request?.id || "the card"} (tier ${tier}) - the cut stands and the row says the filing waits`,
      );
      this.stampInitiativeAttach(who, task?.id, {
        state: "asked",
        initiative,
        requestId: out.request?.id || null,
        at: new Date(this.nowMs()).toISOString(),
        by: String(who || "reader"),
      });
      return out;
    }
    if (out.changed === false) return out;
    this.journalAdd(
      "initiative",
      null,
      `#${row}: the filing put ${what}${at ? ` and ${owner}` : ""} on "${out.initiative?.title || initiative}" (${initiative}) from wave ${waveId}, by ${String(who || "reader")}`,
    );
    return out;
  }

  /** The tier in force at this cut: the injected reader first, else the same config key the settings route writes. */
  initiativeTierOf() {
    if (typeof this.initiativeTier === "function") {
      try {
        return initiativeTierFrom(this.initiativeTier());
      } catch {
        // a reader that throws is the strict setting, never "no question"
        return initiativeTierFrom(null);
      }
    }
    return initiativeTierFrom(this.config?.initiativePermissions);
  }

  /**
   * WHAT THE ROW SAYS ABOUT ITS WAVE'S FILING (queue row 1198): `{state, initiative, requestId, at, by}`, written by the
   * cut when the tier asks and again when the reader's yes files it. One field on the row, nothing else touched: the
   * state, the run and the reason are the settle's and a park is the reader's, so only this record moves.
   *
   * Best-effort, like every queue write from a cut: a file that refuses is a journal line, never a lost cut.
   * @returns {object|null} the written row, or null when there was nothing to write
   */
  stampInitiativeAttach(who, taskId, record) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0 || !record || typeof record !== "object") return null;
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    let file = null;
    try {
      file = this.queuePathOf(rec);
    } catch {
      return null;
    }
    if (!file) return null;
    try {
      const out = readQueueFile(file);
      if (!out.found) return null;
      const tasks = (out.tasks || []).map((t) => (Number(t?.id) === id ? { ...t, initiativeAttach: record } : t));
      if (!tasks.some((t) => Number(t?.id) === id)) return null;
      this.writeQueue(file, tasks, out.nextId);
      this.emit();
      return tasks.find((t) => Number(t?.id) === id) || null;
    } catch (err) {
      this.journalAdd("initiative-unlinked", null, `#${id}: the filing state could not be written on the row (${reasonOf(err)}) - the cut stands`);
      return null;
    }
  }

  /**
   * The write a RESUME owes the row it belongs to: a new run on a thread a queue row already names.
   *
   * A reply continues the same agent — same thread, same tree — so nothing about the row's thread changes. What
   * changes is WHICH run is doing the work, and without this write the row would keep naming the attempt that failed
   * while its retry carried the work: exactly the defect the cut's link closes (`linkSpawnTask`), one door over,
   * because a verdict read off the thread slug cannot tell two records on that thread apart.
   *
   * ONE row is written, not every row that shares the thread. A resume is one row's retry: a row whose own run is
   * still live is somebody else's record on that thread, and giving it this run id would make two rows claim one run
   * — the phantom-on-paper version of the bug this field removes. So the candidates are the open rows on that thread
   * whose named run is over (or which name none at all), and the oldest of those takes the id. Nothing about the
   * row's STATE is written: a park is the reader's decision and a done row is closed, so only the run id moves.
   *
   * Best-effort, like every queue write from a run: a file that refuses is a journal line, never a run that failed
   * to start.
   * @returns {{assistantId: string, id: number, runId: string}|null} the row that was written
   */
  linkResumedRun(thread, job) {
    const thr = String(thread || job?.thread || "").trim();
    const runId = runIdOfJob(job);
    if (!thr || !runId) return null;
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() || [] : [];
    for (const rec of this.assistants || []) {
      let file = null;
      try {
        file = this.queuePathOf(rec);
      } catch {
        file = null;
      }
      if (!file) continue;
      const out = readQueueFile(file);
      if (!out.found || !out.tasks.length) continue;
      const candidates = out.tasks
        .filter((t) => {
          if (t.state === "done" || !taskThreads(t).includes(thr)) return false;
          if (t.runId === runId) return false; // already names this run: nothing to write
          if (!t.runId) return true; // no run id is exactly the row this write is evidence for
          // …and a row whose named run is STILL live is another record's row, not this run's.
          const run = runOfTask(t, jobs);
          return !(run && isLive(run));
        })
        .sort((a, b) => Number(a.id) - Number(b.id));
      const target = candidates[0] || null;
      if (!target) continue;
      const tasks = out.tasks.map((t) => (Number(t.id) === Number(target.id) ? { ...t, runId } : t));
      try {
        this.writeQueue(file, tasks, out.nextId);
      } catch (err) {
        this.journalAdd("queue-run-unlinked", thr, `#${target.id} could not be linked to run ${runId}: ${reasonOf(err)} — the resume is running and the row still names what it did`);
        this.onLog(`assistant: could not link queue task #${target.id} to run ${runId} (${reasonOf(err)})`);
        return null;
      }
      this.journalAdd("queue", rec.threadId, `#${target.id} ${clip(target.title, 90)} — the resume on ${thr} now carries run ${runId}`);
      this.emit();
      return { assistantId: rec.id, id: target.id, runId };
    }
    return null;
  }

  /**
   * The other half of a stage start that never happened: the driver asked for a worker for #id at `stage`, the
   * spawner refused, and the row is still queued at that stage — so the row parks with the sentence instead of asking
   * again on the next tick. A park is a decision, and a start that cannot be made is one. The stage is checked
   * because the row may have moved between the request and the refusal: a failure about a stage the row has left is
   * not a reason to park the stage it is in.
   * @returns {object|null} the parked task, or null when there was nothing to park
   */
  parkPipelineStart(who, taskId, { stage = null, reason = "", code = null, fact = null } = {}) {
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const task = out.tasks.find((t) => Number(t.id) === Number(taskId)) || null;
    if (!task || task.state !== "queued") return null;
    const run = task.pipelineRun;
    if (stage && run && String(run.stage || "") !== String(stage)) return null;
    const why = String(reason || "the stage's worker could not be started");
    // A refused start is a decision, and it is written with the code the driver uses for it: the row's sentence, the
    // journal line and the stage run all read the same fact (§6.2), so "why did nothing start" is answerable later.
    // The caller may NAME the code and the fact — a fan-out's conflict is not a spawn refusal, and its paths belong in
    // the structured record rather than only in the sentence (lib/pipeline-aggregate.js).
    const decision = {
      by: "panel",
      trigger: "start-refused",
      code: code || DRIVE_FAULTS.START_REFUSED,
      at: new Date(this.nowMs()).toISOString(),
      fact: isObject(fact) ? { ...fact, reason: why } : { kind: "spawn", reason: why, stage: run ? run.stage : null, pipeline: run ? run.pipeline : null },
      reason: why,
    };
    const parked = setTaskState(out.tasks, taskId, "parked", { by: "panel", reason: why, at: new Date(this.nowMs()), hold: { kind: "manual" } });
    if (!parked) return null;
    const decided = recordStageDecision(parked.task, decision);
    const tasks = parked.tasks.map((t) => (Number(t.id) === Number(taskId) ? decided : t));
    try {
      this.writeQueue(file, tasks, out.nextId);
    } catch (err) {
      this.onLog(`assistant: could not park #${taskId} after a refused start (${reasonOf(err)})`);
      return null;
    }
    this.journalAdd("queue", null, `#${taskId} ${clip(task.title, 90)} — parked by the panel: ${why}`);
    this.emit();
    return decided;
  }

  /**
   * The row a replayed SPAWN already linked, if it did: a task with a current thread AND a worktree is the record
   * that a cut happened for it. The run is looked up in the job store so the debt can carry the tree and branch
   * `settleSpawnIntent` records; a job the store no longer holds still answers with the row's own tree, because the
   * row is the evidence this replay needs (it exists, and it is linked).
   */
  spawnTaskLinked(who, taskId, { since = 0 } = {}) {
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const out = readQueueFile(this.queuePathOf(rec));
    const task = out.tasks.find((t) => Number(t.id) === Number(taskId)) || null;
    if (!task) return null;
    const thread = currentThread(task);
    if (!thread || !task.worktree) return null;
    // The row was linked by the cut THIS line made only when it started no earlier than the line was first
    // recorded. A row linked before that belongs to an earlier line, and a new SPAWN naming it means a new run.
    const started = Date.parse(String(task.startedAt || "")) || 0;
    if (since && started && started < since) return null;
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
    const job = jobs.find((j) => String(j.thread || "") === thread) || null;
    return { task, thread, job: job || { cwd: task.worktree } };
  }

  /**
   * THE ARM SEED (queue row 1650). A run's panel instance is built under `<scratch>/<runId>/arm` with an assistant
   * state of its own, and that state started empty: `queue.json` held `version, nextId, tasks` with ZERO tasks while
   * the live store held all 200 rows, so the row check answered `no task #1648 ...` about a row that existed.
   *
   * This runs ONCE, at boot, BEFORE `loadAssistants` and `loadQueues`, because that is the only moment the scaffold is
   * still a scaffold: the roster and each queue are copied from the live store when - and only when - the arm's own
   * copy holds nothing (lib/arm-state.js `seedArmState` owns that rule). The live store is only ever READ.
   *
   * `this.arm` carries the answer the row check words its refusal from: an arm left deliberately empty (`armSeed:
   * false`) keeps the facts but no rows, and a refusal then names the arm and the live store's count instead of
   * saying there is no such row.
   * @returns {{arm: boolean, source: string|null, liveStateDir: string|null, seed: boolean, seedSource: string, seeded?: object}}
   */
  seedArmState() {
    const stateDir = path.dirname(this.file);
    const link = armLinkFor({ config: this.config || {} });
    this.arm = { ...link };
    if (!link.arm) return this.arm;
    const where = String(link.liveStateDir || "").replace(/\\/g, "/");
    if (!link.seed) {
      // DELIBERATELY EMPTY, and it says so in the panel's own log rather than looking like a store that failed.
      this.onLog(`assistant: ${stateDir.replace(/\\/g, "/")} is an arm of ${where} and is left empty on purpose (${link.seedSource}) - a SPAWN naming a live row will say so instead of claiming there is no such row`);
      this.journalAdd("queue", null, `this panel is an arm of ${where}; its assistant state is left empty on purpose (${link.seedSource})`);
      return this.arm;
    }
    const out = seedArmFromLive({ armStateDir: stateDir, assistantsFile: this.assistantsFile, liveStateDir: link.liveStateDir, log: (line) => this.onLog(`assistant: ${line}`) });
    this.arm.seeded = out;
    const rows = out.queues.reduce((n, q) => n + q.tasks, 0);
    if (out.roster.copied || rows) {
      const said = `seeded this arm from ${where}: ${out.roster.copied ? `${out.roster.ids.length} assistants, ` : ""}${out.queues.length} queue${out.queues.length === 1 ? "" : "s"} holding ${rows} row${rows === 1 ? "" : "s"}`;
      this.journalAdd("queue", null, `${said} (queue row 1650)`);
    }
    return this.arm;
  }

  /**
   * The row check's evidence about the arm it is answering from, or null on the live board.
   *
   * `armQueueFacts` gives the arm's own count for one assistant against the live store's count for the same one; the
   * refusal (lib/spawn-check.js `rowRefusal`, code `task-missing-arm`) words itself from this pair when the arm holds
   * nothing. Both are reads: the live store is never opened here to write.
   * @param {object|null} rec the assistant record the row would belong to
   * @returns {{arm: true, armFile: string, armTasks: number, liveFile: string, liveTasks: number}|null}
   */
  armStateFacts(rec) {
    const live = this.arm && this.arm.arm === true ? String(this.arm.liveStateDir || "").trim() : "";
    if (!live || !rec) return null;
    return armQueueFacts({ armStateDir: path.dirname(this.file), liveStateDir: live, assistantId: rec.id, seedSource: this.arm.seedSource });
  }

  /**
   * Seed a queue file for every assistant at boot. The brief asks for a store "for every assistant including #1", and
   * a file that only appears on the first write makes "where is my queue?" a question with no answer. Best-effort: a
   * read-only data directory must not stop the panel booting.
   */
  loadQueues() {
    for (const rec of this.assistants) {
      const file = this.queuePathOf(rec);
      try {
        if (!existsSync(file)) this.writeQueue(file, [], 1);
      } catch (err) {
        this.onLog(`assistant: could not seed ${file} (${reasonOf(err)}) — its queue starts when the first task does`);
      }
    }
    return this.assistants.length;
  }

  /**
   * The settings in force for ONE assistant. #1 answers with the class's own live settings — the object every sentry
   * pass, wake and turn has always read — so nothing about the first assistant changes. An extra assistant answers
   * with the built-in defaults overlaid with its own file: a knob it never chose is at its default, never at
   * Assistant #1's value, which is the whole point of the item that asked for this.
   */
  settingsFor(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec || rec.id === PRIMARY_ASSISTANT) return this.settings;
    const profile = this.profileOf(rec.id);
    return {
      ...DEFAULTS,
      ...pickSettings(profile.settings || {}, DEFAULTS),
      rules: { ...DEFAULTS.rules, ...pickRules(profile.rules || {}) },
    };
  }

  /**
   * Which assistant owns a thread: the authority for what a finished turn of that thread may do. A thread a hard
   * restart left behind is still that assistant's — a late settle on it must be filed as this assistant's, not as a
   * worker's that happens to have an odd name.
   */
  assistantIdForThread(thread) {
    const t = String(thread || "");
    return (
      this.assistants.find((a) => a.threadId === t || (Array.isArray(a.previousThreads) && a.previousThreads.includes(t)))?.id || null
    );
  }

  /**
   * Which assistant a WATCH belongs to, resolved at READ time and never written back.
   *
   * A watch created since the split carries its own stamp (`assistantId`, written by the turn or the tab that made
   * it). The ones written before it have none — the list was one unowned panel-wide array — so the THREAD answers:
   * a watch on an assistant's own thread is that assistant's, and anything else is Assistant #1's, because every
   * watch was #1's before a second assistant existed. The store is deliberately NOT rewritten: the legacy list is
   * the record of what was watched, and a boot that stamped forty old records would make this indistinguishable
   * from a migration.
   */
  watchOwnerOf(watch) {
    const stamped = String(watch?.assistantId || "").trim();
    if (stamped && this.assistants.some((a) => a.id === stamped)) return stamped;
    return this.assistantIdForThread(watch?.thread) || PRIMARY_ASSISTANT;
  }

  /** One assistant's watches, in the store's own order (oldest first, as `slice(-10)` reads them). */
  watchesFor(id = PRIMARY_ASSISTANT) {
    return this.watches.filter((w) => this.watchOwnerOf(w) === id);
  }

  /**
   * Which assistant an ALERT belongs to, resolved at READ time and never written back.
   *
   * Every alert fired since the split carries its own `assistantId` (see `fired()`), #1's too. The records written
   * before that have none — the list was one panel-wide array — so the THREAD answers, exactly as it does for a
   * watch: an alert about an assistant's own turn is that assistant's, and anything else is Assistant #1's, because
   * every alert was #1's before a second assistant existed. A spawn card has no thread (nothing runs yet), so its
   * own ask carries the stamp in `spawn.assistantId`; that is the next rung. The store is deliberately NOT rewritten:
   * stamping forty old records at boot would make this indistinguishable from a migration, and this is a read.
   */
  alertOwnerOf(alert) {
    const stamped = String(alert?.assistantId || "").trim();
    if (stamped && this.assistants.some((a) => a.id === stamped)) return stamped;
    const asked = String(alert?.spawn?.assistantId || "").trim();
    return this.assistantIdForThread(alert?.thread) || (asked && this.assistants.some((a) => a.id === asked) ? asked : null) || PRIMARY_ASSISTANT;
  }

  /**
   * The panel project a tree stands in, by path: the tree itself or a directory under the project's checkout.
   * The owner store is keyed `<project>::<the tree's six-hex tag>` (lib/locks.js `ownerKey`), so a lookup that
   * guessed the project would miss the record and quietly read Assistant #1.
   */
  projectNameFor(treePath) {
    const p = normPath(treePath || "");
    if (!p) return null;
    let best = null;
    for (const pr of this.getProjects() || []) {
      const root = normPath(pr?.path || "");
      if (!root) continue;
      if (p === root || p.startsWith(`${root}/`)) {
        if (!best || root.length > best.root.length) best = { root, name: pr.name };
      }
    }
    return best ? best.name : null;
  }

  /**
   * The tree's owner as the reader set it, or null when no tree was ever moved off Assistant #1. An id that is no
   * longer on the board answers null too, exactly as the row's own fallback does: a run must never be handed to an
   * assistant this panel has no thread, settings or queue for.
   */
  ownerOfTree({ path: treePath = null, project = null, branch = null } = {}) {
    if (!this.locks || !treePath) return null;
    const name = String(project || "").trim() || this.projectNameFor(treePath);
    if (!name) return null;
    let stored = null;
    try {
      stored = this.locks.owner({ project: name, path: treePath, branch: branch || null });
    } catch {
      return null; // a store that cannot answer must not invent an owner
    }
    const id = String(stored || "").trim();
    if (!id) return null;
    return this.assistants.some((a) => a.id === id) ? id : null;
  }

  /**
   * Which assistant a RUN belongs to -- the routing answer `fired()`, `noteSettle()` and `wake()` ask, decided in
   * ONE place.
   *
   * Three answers, in order, and the order is the feature:
   *   1. the THREAD, when it is an assistant's own -- its turns are its own by definition;
   *   2. the TREE the run stands in, when the reader handed that tree to another assistant (`locks.owners`, keyed on
   *      the six-hex tag a rename keeps). This outranks the run's stamp, because a handover is meant to take the
   *      tree's runs with it, including the ones that started before the reader pressed it;
   *   3. the run's own STAMP (`job.assistantId`), written when an assistant started it.
   * Nothing answers -> null, and every caller reads that as Assistant #1: every run was #1's before a second
   * assistant existed, and a worker thread belongs to no assistant at all.
   */
  assistantIdForJob(job) {
    const byThread = this.assistantIdForThread(job?.thread);
    if (byThread) return byThread;
    const tree = jobTreePath(job) || null;
    const byOwner = this.ownerOfTree({ path: tree, project: job?.project || job?.origin?.project || null, branch: job?.branch || null });
    if (byOwner) return byOwner;
    const stamped = String(job?.assistantId || "").trim();
    return stamped && this.assistants.some((a) => a.id === stamped) ? stamped : null;
  }

  /** The board's director, by ROLE. An assistant's own card goes up to this record, never sideways to its own thread. */
  directorAssistant() {
    return (this.assistants || []).find((a) => String(a.roleId || "") === ASSISTANT_DIRECTOR_ID) || null;
  }

  /**
   * WHO a clarify card is handed to when the reader presses `Ask owner`.
   *
   * The rule is the reader's, and it is two cases:
   *   a WORKER's card goes to the assistant that owns the asking run - the same routing answer `fired()` used for
   *   the card's own alert, so the assistant whose page already holds the question is the one woken;
   *   an ASSISTANT's own card goes UP to the director, because the asker's thread is parked on that very question and
   *   a wake to it is held while the thread is live (lib/assistant/wakes.js `flushWakes`). That hand-off would wait
   *   for the answer it exists to produce.
   *
   * Pure classification in lib/clarify-owner.js `ownerRoute`; this method only resolves the ids and names. A board
   * with no director is not offered the up hand-off and says why, rather than waking the asker sideways.
   */
  clarifyOwnerFor(job) {
    const own = this.isOwnRun(job);
    const ownerId = own ? "" : this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
    const director = own ? this.directorAssistant() : null;
    const ownerName = ownerId ? this.assistantRecord(ownerId)?.name || String(ownerId) : "";
    return ownerRoute({
      own,
      ownerId,
      ownerName,
      directorId: director ? director.id : "",
      directorName: director ? director.name : "",
    });
  }

  // ---- the watchdog's owner, and its delivery ---------------------------------------------------
  //
  // THE DEFECT THESE METHODS EXIST FOR. The panel has ONE watchdog, and its announce used to be one turn on
  // Assistant #1's page whatever queue or thread the run came from, with no owner anywhere in the words. A reader
  // looking at #1's transcript could not tell whose row a LONG RUN line was about, and the assistant that could act
  // on it (the one whose queue held the row) never saw it. The sweep now labels every line with its owner, and the
  // announce is SAID on the owner's own page: #1 keeps the block only for an owner nobody resolved, an owner whose
  // switch is off, or an owner that hands a subject on (the escalation keeps the ledger copy).


  /**
   * The assistant whose QUEUE holds the row a run carried, or null. The queue file's directory is the only place a
   * row's owner is recorded, so this asks every assistant's queue the same question `queueRowForJob` answers for one
   * of them: does this run's thread (or tree) appear on one of your open rows?
   */
  queueOwnerForJob(job) {
    if (!job) return null;
    for (const rec of this.roster()) {
      // A queue that cannot be read is not evidence, and a read cost has to stay bounded: `queueRowForJob` already
      // swallows that case and answers null.
      if (this.queueRowForJob(rec.id, job)) return rec.id;
    }
    return null;
  }

  /**
   * WHICH ASSISTANT OWNS A RUN, for the watchdog's alert text and its delivery. Four RECORDED answers, in order,
   * and no guess after them:
   *
   *   1. the QUEUE ROW the run carried - the queue file's directory is the owner, and this outranks everything
   *      because a row is the unit of work an assistant acts on;
   *   2. the run's THREAD, when it is an assistant's own turn (`assistantIdForThread`);
   *   3. the TREE's recorded owner (`locks`), for a run in a tree the reader handed to another assistant;
   *   4. the run's own `assistantId` stamp, written when an assistant started it.
   *
   * null means "owner unknown", and the alert says exactly that. It is never Assistant #1: every alert used to be
   * #1's by absence, and that absence is what let another assistant's run be reported as #1's own work.
   */
  sentryOwnerOf(job) {
    if (!job || typeof job !== "object") return null;
    const byQueue = this.queueOwnerForJob(job);
    if (byQueue) return byQueue;
    const byThread = this.assistantIdForThread(job.thread);
    if (byThread) return byThread;
    const tree = jobTreePath(job) || null;
    const byOwner = tree
      ? this.ownerOfTree({ path: tree, project: job.project || job.origin?.project || null, branch: job.branch || null })
      : null;
    if (byOwner) return byOwner;
    const stamped = String(job.assistantId || "").trim();
    return stamped && this.assistants.some((a) => a.id === stamped) ? stamped : null;
  }

  /** Every run the board shows with the assistant that owns it, for the watchdog's own labelling pass. */
  watchdogOwners(list = null) {
    const jobs = Array.isArray(list) ? list : this.jobs?.list?.() || [];
    const owners = {};
    for (const job of jobs) {
      const id = String(job?.id == null ? "" : job.id).trim();
      if (id) owners[id] = this.sentryOwnerOf(job);
    }
    return owners;
  }

  /**
   * Who an alert is DELIVERED to, in order, deduplicated and restricted to assistants this panel has. A record that
   * names its own recipients (`deliveries`, written by the watchdog's announce) keeps them; every other alert is
   * delivered to its resolved owner alone, exactly as before.
   */
  alertDeliveries(alert) {
    const named = Array.isArray(alert?.deliveries) && alert.deliveries.length ? alert.deliveries : null;
    const list = named || [this.alertOwnerOf(alert)];
    const ids = [];
    for (const raw of list) {
      const id = String(raw || "").trim();
      if (id && this.assistants.some((a) => a.id === id) && !ids.includes(id)) ids.push(id);
    }
    // A record nobody valid can receive still belongs to its resolved owner: an alert must not vanish because a
    // hand edit emptied its recipient list.
    if (!ids.length) {
      const fallback = String(this.alertOwnerOf(alert) || "").trim();
      if (fallback) ids.push(fallback);
    }
    return ids;
  }

  /**
   * WHERE a watchdog alert is SAID, and WHO it is delivered to.
   *
   * The block's home is the resolved OWNER's page: the assistant whose queue, thread or tree the run belongs to is
   * the one that can act on it, and a copy on Assistant #1's page for every alert was the cross-queue noise this
   * routing removes. #1 keeps the block in exactly three cases, and only those: nobody resolved an owner, the
   * owner's own switch is off (its page could not take a turn), or the owner hands a subject on (`escalateTo`) -
   * an escalation keeps the sentry's ledger copy so the hand-over has a witness.
   *
   * `pages` is say order. `recipients` is delivery order: the pages first, then the escalation list as an EXTRA
   * set. An escalation list is never a replacement: the owner still receives its own alert.
   * @returns {{pages: string[], recipients: string[]}}
   */
  watchdogRoute(owner) {
    const ids = [];
    const add = (raw) => {
      const id = String(raw || "").trim();
      if (id && this.assistants.some((a) => a.id === id) && !ids.includes(id)) ids.push(id);
    };
    const known = String(owner || "").trim();
    // The owner's page can take the block only when the panel has that assistant AND its switch is on - the same
    // `enabled` `say()` refuses on, so a page that would throw is never chosen as the fallback's rival.
    let ownerPages = false;
    try {
      ownerPages = Boolean(known) && this.assistants.some((a) => a.id === known) && Boolean(this.settingsFor(known).enabled);
    } catch {
      ownerPages = false;
    }
    let list = [];
    try {
      list = this.profileOf(known || PRIMARY_ASSISTANT).escalateTo || [];
    } catch {
      list = [];
    }
    const pages = [];
    if (ownerPages) pages.push(known);
    if (!ownerPages || list.length) pages.push(PRIMARY_ASSISTANT);
    for (const id of pages) add(id);
    for (const id of list) add(id);
    return { pages, recipients: ids };
  }

  /**
   * The ONE record for one run's watchdog alert. A long run is a live condition said on every pass, so a pass that
   * finds the record still open keeps its id and refreshes its words: every page that shows it keeps one row, and a
   * settle closes one record rather than a copy per recipient.
   */
  openWatchdogAlert({ jobId, job, owner, line, kind }) {
    const key = `watchdog|${jobId || line}`;
    const recipients = this.watchdogRoute(owner).recipients;
    const when = this.atIso();
    let alert = this.alerts.find((a) => a.key === key && a.status === "open") || null;
    if (!alert) {
      alert = {
        id: randomUUID().slice(0, 8),
        key,
        rule: "watchdog",
        severity: "warn",
        thread: job?.thread || null,
        turnId: jobId || null,
        title: line,
        detail: line,
        evidence: [],
        at: when,
        status: "open",
        level: "wake",
        assistantId: owner || PRIMARY_ASSISTANT,
        deliveries: recipients,
      };
      this.alerts.push(alert);
      if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    } else {
      alert.title = line;
      alert.detail = line;
      alert.at = when;
      alert.deliveries = recipients;
      alert.assistantId = owner || alert.assistantId || PRIMARY_ASSISTANT;
      alert.thread = job?.thread || alert.thread || null;
    }
    alert.watchdog = { jobId: jobId || null, kind: kind || null, owner: owner || null, ownerUnknown: !owner };
    this.journalAdd("watchdog", alert.thread, line);
    this.persist();
    return alert;
  }

  /**
   * THE WATCHDOG'S ANNOUNCE. The panel's watchdog hands over the runs it decided are news; this re-resolves each
   * run's owner from the board (never from the caller's word), writes ONE record per run, and says the block on the
   * page that can act on it - the resolved OWNER's page. Assistant #1's page keeps the block only when nobody
   * resolved an owner, the owner's own switch is off, or the owner hands a subject on (`escalateTo`); the
   * escalation's copy is the sentry's ledger. One say is made PER PAGE, so two runs that belong to one assistant
   * are one block with two lines, and every alert id is the same on every copy - a later settle clears the one
   * record each page points at.
   *
   * A busy page refuses the whole announce (say throws), which is the tool's signal to keep its one-shot state and
   * retry next pass: a report that never landed must not be consumed. When a later page is the one that refuses,
   * the earlier pages were said; the retry re-says the same block, which is the noise a repeat pass already makes,
   * never a lost report.
   */
  async announceWatchdog(alerts = []) {
    const list = (Array.isArray(alerts) ? alerts : []).filter((a) => a && typeof a === "object" && (a.jobId || a.id || a.line));
    if (!list.length) return { ok: true, said: false, lines: [], alerts: [] };
    const built = list.map((entry) => {
      const jobId = String(entry.jobId || entry.id || "").trim();
      let job = null;
      try {
        job = jobId && typeof this.jobs?.get === "function" ? this.jobs.get(jobId) : null;
      } catch {
        job = null;
      }
      // A run the store has let go still names its thread and its run id; those are what resolution reads, and a
      // run that names neither reads as "owner unknown".
      const subject = job || {
        id: jobId || null,
        thread: entry.thread || null,
        runId: entry.runId || null,
        worktreePath: entry.worktreePath || null,
      };
      const owner = this.sentryOwnerOf(subject);
      const line = withOwner(entry.line || `WATCHDOG ${jobId || "a run"}`, owner);
      return { jobId, job, owner, line, kind: entry.kind || null };
    });

    // ONE record per run, then ONE say per page. The ids are made before the says so every turn's own origin names
    // the records it is about; a refused say leaves them open for the retry, which re-uses the same records. The
    // pages are read from the same route that picked the recipients, so a page and the record cannot disagree.
    const routes = built.map((b) => this.watchdogRoute(b.owner));
    const records = built.map((b) => this.openWatchdogAlert(b));
    const byPage = new Map();
    for (let i = 0; i < records.length; i += 1) {
      for (const page of routes[i].pages) {
        if (!byPage.has(page)) byPage.set(page, []);
        byPage.get(page).push(i);
      }
    }
    const turns = [];
    for (const [page, indexes] of byPage) {
      const lines = indexes.map((i) => built[i].line);
      const turn = await this.say(watchdogAnnounceText(lines), {
        assistantId: page,
        origin: { kind: "watchdog", alerts: indexes.map((i) => records[i].id), reason: clip(lines.join(" | "), 300) },
      });
      turns.push({ assistantId: page, turn });
    }

    // ONE wake per assistant per alert, each carrying that alert's id. A page that was SAID has the alert already -
    // the owner's own page, and #1's ledger copy when it carries one - so it is not woken a second time; every
    // other recipient (the escalation list) is.
    let wakes = 0;
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      const saidOn = new Set(routes[i].pages);
      for (const who of this.alertDeliveries(rec)) {
        if (saidOn.has(who)) continue;
        const sent = this.wake(`[watchdog] ${rec.title}`, rec.id, "watchdog", { assistantId: who, exact: true });
        // A wake the door refused (that assistant switched off) is not a delivery, and the answer must not claim
        // one: `wake()` has already journalled the refusal with its own reason.
        if (sent && sent.queued !== false) wakes += 1;
      }
    }
    return {
      ok: true,
      said: true,
      job: turns.length ? turns[0].turn : null,
      pages: turns.map((t) => t.assistantId),
      lines: built.map((b) => b.line),
      wakes,
      alerts: records.map((a) => ({ id: a.id, owner: a.watchdog?.owner || null, deliveries: this.alertDeliveries(a) })),
    };
  }

  /**
   * THE DIRECTOR'S SEND DOOR, for the watchdog's idle-queue nudge (queue row 1787, lib/idle-queue.js).
   *
   * The door is the same one a `MESSAGE <assistant> | <words>` line goes through: one `say` on the target's own
   * thread, stamped `assistant-message` with the sender's name, which is the chip the reader has been reading as
   * `[Director -> you]` since the Director's two powers shipped. What differs is only WHO dials it: the Assistant
   * Director a turn at a time, or the watchdog on its clock when an assistant has held queued rows with nothing of
   * its own running for the whole window. The words are built by lib/idle-queue.js, so the nudge and its test
   * cannot word the same instruction two ways.
   *
   * THREE REFUSALS, and each is a rule rather than a defence:
   *   - a live run of that assistant is a 409: a wake that opened a second turn on a working thread is the defect
   *     the one-worker-per-thread check exists for, and a NUDGE has no standing to override it;
   *   - the same episode twice is a 409: the watchdog's state file is the durable debounce, and this is the
   *     in-process one, for a replay that arrives after the file was read but before it was written;
   *   - a line carrying an @-mention is a 400. Nothing this door says may mention a person, ever; the check is here
   *     because a caller is not the place to trust with the hard rule.
   */
  async sendIdleDirective(assistantId, { text = "", rows = [], episode = "", reason = "" } = {}) {
    const want = String(assistantId || "").trim();
    if (!want) {
      const err = new Error("an idle-queue directive needs an assistantId");
      err.code = "directive-no-assistant";
      throw err;
    }
    // `assistantRef`, never `assistantRecord`: the latter FALLS BACK to Assistant #1, and a typo in a watcher's
    // target would then nudge a different assistant's thread and report success - the exact silence this feature
    // exists to end, wearing a delivery.
    const rec = this.assistantRef(want);
    if (!rec) {
      const err = new Error(`no assistant answers to "${want}" on this panel, so nothing was sent`);
      err.code = "assistant-unknown";
      throw err;
    }
    const words = String(text || "").trim();
    if (!words) {
      const err = new Error("an idle-queue directive needs its text");
      err.code = "directive-empty";
      throw err;
    }
    if (carriesMention(words)) {
      const err = new Error("an idle-queue directive may not carry an @-mention: a parked row is never announced to a person");
      err.code = "directive-mention";
      throw err;
    }
    if (this.assistantLive(rec.id)) {
      const err = new Error(
        `${rec.name || rec.id} has a live turn, so the idle nudge was not sent - a watcher never opens a second run on a working thread`,
      );
      err.code = "assistant-live";
      throw err;
    }
    const key = `${rec.id}|${String(episode || "").trim() || words.slice(0, 120)}`;
    const seen = this.idleDirectives.get(key);
    if (seen && this.nowMs() - seen < 6 * 60 * 60_000) {
      const err = new Error(`${rec.name || rec.id} was already sent this directive (${new Date(seen).toISOString()}), so it was not sent twice`);
      err.code = "directive-sent";
      throw err;
    }
    this.idleDirectives.set(key, this.nowMs());
    if (this.idleDirectives.size > 200) {
      for (const [old, at] of this.idleDirectives) {
        if (this.idleDirectives.size <= 100) break;
        if (this.nowMs() - at > 6 * 60 * 60_000) this.idleDirectives.delete(old);
      }
    }
    const job = await this.say(words, {
      assistantId: rec.id,
      // The same origin shape lib/assistant/apply.js writes for a MESSAGE line, so one seat reads the same however
      // it arrived: the sender's name rides beside its id, and the reason is what the turn's digest names.
      origin: {
        kind: "assistant-message",
        from: "panel-watchdog",
        name: "Director",
        id: "panel-watchdog",
        thread: null,
        reason: clip(String(reason || "the idle queue"), 300),
      },
      display: `watch: idle queue - ${Array.isArray(rows) ? rows.length : 0} row(s) queued`,
    });
    this.journalAdd(IDLE_QUEUE_RULE, rec.threadId || null, `the idle nudge was sent to ${rec.name || rec.id} (job ${job?.id || "?"}) - ${clip(words, 200)}`);
    return { ok: true, assistantId: rec.id, episode: key, job };
  }

  /**
   * THE READER'S PARKED CARD (lib/idle-queue.js `parkedCard`). One card for every row parked on a person or on a
   * permission: what it waits on, how long it has waited, and the three actions the reader has.
   *
   * It is an ALERT on Assistant #1's page and NOT `fired()`, deliberately. `fired` reads the rule's level from the
   * reader's settings, and a reader who raised `idlequeue` to `wake` would then have this card wake the assistant
   * whose row is parked - the one ping the hard rule forbids. So the record is written at level `alert`: it is
   * drawn, it counts in the badge, and it starts nothing, whatever any setting says.
   */
  fileParkedCard(card = {}) {
    const rows = Array.isArray(card?.rows) ? card.rows.filter((r) => r && r.id) : [];
    if (!rows.length) {
      const err = new Error("a parked card needs at least one row");
      err.code = "card-empty";
      throw err;
    }
    const key = `idlequeue|${String(card.key || "").trim() || rows.map((r) => `${r.assistantId || ""}#${r.id}`).join("|")}`;
    const words = `${String(card.title || "")} ${String(card.prompt || "")} ${rows.map((r) => `${r.title || ""} ${r.blocker?.label || ""}`).join(" ")}`;
    if (carriesMention(words)) {
      const err = new Error("a parked card may not carry an @-mention: these rows wait on a person and a person is never mentioned");
      err.code = "card-mention";
      throw err;
    }
    const lines = rows.map((r) => {
      const who = r.assistantId ? ` (${r.assistantId})` : "";
      return `#${r.id}${who} ${r.title || "a row"} - parked on ${r.blocker?.label || "a person"} for ${r.waited || "0 min"}`;
    });
    const open = this.alerts.find((a) => a.key === key && a.status === "open") || null;
    if (open) return { ok: true, card: open, changed: false };
    const detail = `${lines.join(" · ")}. Nothing was started and nobody was pinged: leave parked, unpark, or drop.`;
    const alert = {
      id: randomUUID().slice(0, 8),
      key,
      rule: IDLE_QUEUE_RULE,
      severity: "info",
      thread: this.threadOf(PRIMARY_ASSISTANT),
      turnId: null,
      title: clip(String(card.title || "rows parked on a person or a permission"), 200),
      detail: clip(String(card.prompt || detail), 1200),
      evidence: rows.slice(0, 12).map((r) => ({ label: `#${r.id}`, value: clip(`${r.title || "a row"} - ${r.blocker?.label || "a person"}, ${r.waited || "0 min"}`, 220) })),
      at: this.atIso(),
      status: "open",
      level: "alert",
      assistantId: PRIMARY_ASSISTANT,
      draft: null,
      parked: false,
      // The three answers, in the panel's own choice shape (letter, value, label, destructive) plus the queue write
      // each press means. A surface that draws a card draws this one; nothing here needs a second vocabulary.
      choices: Array.isArray(card.choices) ? card.choices : [],
      // THE ROWS THE CHOICES ARE ABOUT (queue row 1791). A choice carries the WRITE (`state: queued`, `delete`) and
      // no id, so the record has to carry the rows it names or a surface can only read the card and walk to the Queue
      // tab - which is the gap this field closes. `id` and `assistantId` are what a press addresses; the rest is what
      // the card already draws. It is the OFFER the card was built from (lib/idle-queue.js `offerOf`), never a name:
      // `blocker.label` is `a person` or `permission rw_...`, so the no-ping rule holds on the record as it holds on
      // the card.
      rows: rows.map((r) => ({
        id: r.id,
        assistantId: r.assistantId || null,
        title: clip(String(r.title || "a row"), 90),
        blocker: { kind: String(r.blocker?.kind || "person"), label: String(r.blocker?.label || "a person") },
        waited: String(r.waited || "0 min"),
      })),
      requestId: null,
      multiSelect: false,
      runId: null,
      eventKind: null,
    };
    this.alerts.push(alert);
    if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    this.journalAdd(IDLE_QUEUE_RULE, alert.thread, `the parked card ${alert.id} was filed with ${rows.length} row(s): ${clip(lines.join(" · "), 300)}`);
    this.persist();
    this.emit();
    return { ok: true, card: alert, changed: true };
  }

  /**
   * THE ROSTER, in ladder order: assistant-1 first, then upward by number. The record file's own order is not the
   * promise — a store edited by hand can list #3 before #2 — and the ladder's whole rule is "walk from #1 upward".
   * A panel whose assistant file could not be read answers with Assistant #1's thread, so a wake still has a door.
   */
  roster() {
    const list = this.assistants.filter((a) => a && a.id);
    if (!list.length) return [{ id: PRIMARY_ASSISTANT, name: "Assistant #1", threadId: ASSISTANT_THREAD }];
    return [...list].sort((a, b) => (Number(assistantNumber(a.id)) || 0) - (Number(assistantNumber(b.id)) || 0));
  }

  /**
   * One assistant's health, for the wake ladder: the newest run on ITS OWN thread, and whether that run failed.
   *
   * The thread is the boundary on purpose. A worker's failed run says nothing about whether the assistant can answer
   * a wake — it says something about that worker — so only the assistant's own turns are read. A store that cannot
   * answer is treated as having no runs rather than as a failure: the ladder must not invent a dead assistant out of
   * a read that threw.
   *
   * A run is failed when the store's status says `failed` OR its outcome word does. The two can disagree — a run the
   * gateway completed with a non-zero exit code is `done` on the card and `failed` in its own result — and the
   * outcome is the run's own verdict. `reason` is that verdict's sentence (or the card's error), which the journal
   * line quotes so a reader can see WHY the board routed around an assistant.
   */
  runHealthFor(record, list = null) {
    const rec = record || null;
    if (!rec) return null;
    let board = list;
    if (!Array.isArray(board)) {
      try {
        board = this.jobs.list() || [];
      } catch {
        board = [];
      }
    }
    const thread = String(rec.threadId || "");
    let last = null;
    for (const j of board) {
      if (!j || String(j.thread || "") !== thread) continue;
      if (!last || newerTurn(j, last)) last = j;
    }
    const base = { id: rec.id, name: rec.name || rec.id, thread, job: null, failed: false, reason: "" };
    // NO run is an eligible assistant: "never ran" is not "failed", and a brand-new assistant must be a candidate.
    if (!last) return base;
    const status = String(last.status || "");
    const outcome = last.outcome && typeof last.outcome === "object" ? last.outcome : null;
    const failed = status === "failed" || String(outcome?.word || "") === "failed";
    const reason = String(outcome?.reason || last.error || (failed ? `the run ended as ${status || "failed"}` : ""));
    return { ...base, job: last, failed, reason };
  }

  /**
   * THE WAKE LADDER: which assistant hears a wake.
   *
   * `preferred` is who the caller MEANS — the tree's owner, the assistant the run belongs to, an explicit id. The
   * rules, in order:
   *   1. the preferred assistant, when its own last run is not `failed` (the owner is preferred, not forced);
   *   2. otherwise the roster walked from Assistant #1 upward, taking the first assistant whose last run is not
   *      `failed` — a run that never ran is eligible;
   *   3. when EVERY assistant's last run failed, the preferred assistant (else #1) keeps the wake. A wake is news
   *      about a run; dropping it because the whole board is having a bad day loses the news with nothing said. The
   *      answer carries `fallback: true` so the journal can say nobody was healthy.
   *
   * `skipped` is every failed assistant the ladder passed over, in roster order, each with its reason. `failed`
   * carries them all (including the one that had to keep a fallback wake), for that journal line.
   */
  wakeTarget(preferred = null) {
    const asked = String(preferred || "").trim() || PRIMARY_ASSISTANT;
    let board = [];
    try {
      board = this.jobs.list() || [];
    } catch {
      board = [];
    }
    const health = this.roster()
      .map((rec) => this.runHealthFor(rec, board))
      .filter(Boolean);
    const want = health.find((h) => h.id === asked) || null;
    const chosen = want && !want.failed ? want : health.find((h) => !h.failed) || null;
    const who = chosen ? chosen.id : want ? want.id : health[0]?.id || PRIMARY_ASSISTANT;
    const failed = health.filter((h) => h.failed);
    return {
      who,
      asked,
      chosen: Boolean(chosen),
      fallback: !chosen,
      skipped: chosen ? failed.filter((h) => h.id !== who) : failed,
      failed,
      health,
    };
  }

  /**
   * One journal line per routed wake: which assistant received it, and which were skipped because their own last run
   * failed — with each skip's reason. A fallback wake says plainly that nobody was healthy, so a reader never has to
   * infer from a wake alone that the board routed around a dead assistant.
   */
  journalWakeRoute(route, thread = null) {
    const label = (h) => `${h.name || h.id}${h.reason ? ` (${clip(h.reason, 100)})` : ""}`;
    const whoName = route.health.find((h) => h.id === route.who)?.name || route.who;
    const skipped = route.skipped.map(label);
    const text = route.fallback
      ? `${whoName} kept the wake though NOBODY was healthy — every assistant's last run failed: ${route.failed.map(label).join("; ") || "none recorded"}`
      : `${whoName} took the wake${skipped.length ? ` — skipped as failed: ${skipped.join("; ")}` : " — no assistant was skipped as failed"}`;
    this.journalAdd("wake-route", thread, text);
    return text;
  }

  /**
   * ONE ASSISTANT'S NAME. A rename is a LABEL and nothing else: the record keeps its `assistant-N` id, so nothing this
   * writes can move the queue file, the thread, the charter path or the state directory — every one of those is
   * derived from the id, and the only store touched here is the assistants file `createAssistant` and `pickRole`
   * already own (never the queue, never a profile, never a charter).
   *
   * The text is trimmed and capped at ASSISTANT_NAME_MAX. An empty (or whitespace-only) name is REFUSED with a message
   * rather than answered as a no-op: a Save that changes nothing and says nothing reads as a rename that did not stick.
   * Duplicates are fine — two assistants may share a name, and the id is what tells them apart.
   */
  renameAssistant(id = PRIMARY_ASSISTANT, rawName = "") {
    const wanted = String(id || "").trim() || PRIMARY_ASSISTANT;
    // Deliberately NOT `assistantRecord`: that falls back to Assistant #1, and a rename aimed at an id this panel does
    // not have must be refused, not filed onto #1's record.
    const rec = this.assistants.find((a) => a.id === wanted) || null;
    if (!rec) throw Object.assign(new Error(`no such assistant: ${wanted}`), { code: "assistant-unknown" });
    const name = pickAssistantName(rawName);
    if (!name) {
      throw Object.assign(new Error("a name cannot be empty — type one, or press Cancel to keep the current name"), {
        code: "name-invalid",
      });
    }
    const before = rec.name;
    const changed = name !== before;
    if (changed) {
      rec.name = name;
      writeAssistantsFile(this.assistantsFile, this.assistants);
      this.journalAdd(
        "assistant",
        rec.threadId,
        `${before} is now called ${name} — the id stays ${rec.id}, so its queue, thread, charter and state directory do not move`,
      );
      this.emit();
    }
    return { target: { id: rec.id, name: rec.name, threadId: rec.threadId }, before, changed };
  }

  /**
   * One assistant's knobs, written to its own file. #1 keeps the route, the file and the aggressive-mode refusals it
   * has always had; an extra assistant gets the same validation on its own profile, and only the keys the reader set
   * are stored, so an untouched knob keeps following its default instead of freezing today's number.
   */
  setSettingsFor(id = PRIMARY_ASSISTANT, patch = {}) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    if (rec.id === PRIMARY_ASSISTANT) return this.setSettings(patch);
    const current = this.settingsFor(rec.id);
    const accepted = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (k === "rules" || k === "assistantId" || k === "id") continue;
      accepted[k] = v;
    }
    const picked = pickSettings(accepted, current);
    const pickedRules = pickRules((patch && patch.rules) || {});
    const profile = this.profileOf(rec.id);
    const stored = {
      settings: { ...(profile.settings || {}), ...picked },
      rules: { ...(profile.rules || {}), ...pickedRules },
      prompt: profile.prompt,
      escalateTo: profile.escalateTo || [],
      // Carried whole: `writeProfileFile` writes the file from what it is handed, and a knob saved from this route
      // must not quietly stop the assistant's standing wake.
      wakeEveryMinutes: profile.wakeEveryMinutes || 0,
      // ...and the sweep cadence's three for the same reason: a knob saved from the Watchdog route writes this
      // whole file, and a field it dropped would quietly put the sweep back on today's cadence.
      ...sweepFieldsFor(profile),
      // ...and the daily clock's list for the same reason again: a settings save writes the whole file, and a
      // dropped list would quietly stop a clock the reader set.
      wakeTimes: pickWakeTimes(profile.wakeTimes),
      // The gateway profile is not a knob this route sets, but it is a field of the same file: a settings save that
      // dropped it would move the assistant back onto the listener's own profile without anyone choosing that.
      gatewayProfile: pickGatewayProfile(profile.gatewayProfile),
    };
    const out = writeProfileFile(this.profilePathOf(rec), stored);
    if (out.error) {
      this.journalAdd("settings-failed", rec.threadId, `could not write ${this.profilePathOf(rec)}: ${out.error}`);
      throw Object.assign(new Error(`could not write ${rec.name}'s settings: ${out.error}`), { code: "profile-write-failed" });
    }
    this.profiles.set(rec.id, stored);
    this.journalAdd("settings", rec.threadId, `${rec.name}: autonomy ${stored.settings.autonomy ?? current.autonomy} · model ${stored.settings.model || "(gateway default)"}`);
    this.emit();
    return this.settingsFor(rec.id);
  }

  /**
   * One assistant's default role prompt, its escalation list and its standing wake - the fields that are not
   * knobs. #1 writes only these keys (its knobs belong to assistant.json); an extra assistant writes them beside
   * its own knobs. Nothing is inferred: a field the caller leaves out keeps what the file holds. The two whitelists
   * the Role tab used to save are gone: the SPAWN switch is the only gate, and the tree a line cuts belongs to the
   * assistant whose turn wrote it.
   *
   * The pane's FRAME used to be here too. It is not any assistant's field any more: one `dockMode` in the panel's
   * own config.json draws every assistant's pane, saved through /api/settings/general. A patch that still names
   * `dock` is ignored here rather than written back into a file this build no longer reads it from.
   */
  saveProfile(id = PRIMARY_ASSISTANT, patch = {}) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const profile = this.profileOf(rec.id);
    // THE SWEEP CADENCE'S THREE are REFUSED BY NAME, never clamped and never rounded: the reader typed them, and they
    // are read together because a floor above its ceiling is a fact about the PAIR, not about either number. The check
    // runs before anything is written, so a refused backoff leaves the rest of the patch unwritten as well.
    const sweepPatch = {};
    for (const field of SWEEP_FIELDS) {
      if (patch[field] === undefined) continue;
      sweepPatch[field] = patch[field] === null || patch[field] === "" ? null : patch[field];
    }
    if (Object.keys(sweepPatch).length) {
      // Only what the file HOLDS is compared: an unset field is absence, never a value to refuse, so a patch that
      // clears one box cannot be reported as a bad number in another.
      const asked = {};
      for (const [field, value] of Object.entries(sweepFieldsFor(profile))) if (value !== null) asked[field] = value;
      for (const [field, value] of Object.entries(sweepPatch)) {
        if (value === null) delete asked[field];
        else asked[field] = value;
      }
      const why = sweepPatchRefusal(asked);
      if (why) throw Object.assign(new Error(why), { code: "sweep-cadence" });
    }
    // THE DAILY CLOCK'S list is refused BY NAME the same way (queue row 1112), before anything is written, so a
    // bad time leaves the rest of the patch unwritten as well: "6:5", "25:00" and "0630" each come back as the
    // sentence that names the key and the value. `undefined` is a save that never mentioned the list (kept), and
    // null or an empty list is a clear (the key leaves the file).
    if (patch.wakeTimes !== undefined) {
      const why = wakeTimesRefusal(patch.wakeTimes);
      if (why) throw Object.assign(new Error(why), { code: "wake-times" });
    }
    // A prompt the reader saves is the reader's, unless the CALLER says who wrote it: a consolidation pass sets the
    // assistant's own prompt and stamps `promptBy: "assistant"` through this same writer, which is what lets the
    // pass's own refusal (never overwrite a reader's prompt) read a fact instead of an inference. The reader's save
    // CLEARS the stamp: absence is the reader's, and the file stays the shape it always had.
    const promptMoved = patch.prompt !== undefined && String(patch.prompt ?? "") !== String(profile.prompt ?? "");
    const promptBy = patch.promptBy !== undefined ? pickPromptBy(patch.promptBy) : promptMoved ? null : profile.promptBy || null;
    const next = {
      ...profile,
      prompt: patch.prompt === undefined ? profile.prompt : String(patch.prompt ?? "").slice(0, PROMPT_CAP),
      promptBy,
      promptAt: patch.promptAt !== undefined ? patch.promptAt : promptMoved ? null : profile.promptAt || null,
      promptFrom: patch.promptFrom !== undefined ? patch.promptFrom.slice(0, 40) : promptMoved ? [] : profile.promptFrom || [],
      // The ordered list of assistants this one would hand a subject to. An assistant is never on its own list, and
      // an id this panel does not have is dropped: the pane offers the records the server sent, and this is defence
      // against a hand edit rather than the only gate. Order is the reader's and is never sorted.
      escalateTo:
        patch.escalateTo === undefined
          ? profile.escalateTo.slice()
          : pickEscalation(patch.escalateTo, rec.id).filter((x) => this.assistants.some((a) => a.id === x)),
      // The standing wake: the interval the panel's sentry reads. A save that names it writes the number the
      // reader chose (0 clears it); a save that leaves it out keeps what the file holds, because a save writes
      // the whole profile and a dropped key is a stopped clock. It used to be readable only from the role that
      // created the assistant, so an assistant whose role had no interval could never be given one (row 1020).
      wakeEveryMinutes:
        patch.wakeEveryMinutes === undefined ? pickWakeEvery(profile.wakeEveryMinutes) : pickWakeEvery(patch.wakeEveryMinutes),
      // The Hermes gateway profile this assistant runs on. A save that leaves the key out keeps what the file holds;
      // "" clears it back to the listener's own profile. The name is normalised here and resolved at use time by
      // lib/gateway-profile.js, which is also the only place that decides whether a name is served.
      gatewayProfile: patch.gatewayProfile === undefined ? pickGatewayProfile(profile.gatewayProfile) : pickGatewayProfile(patch.gatewayProfile),
      // The sweep cadence's three: a save that names one writes it, a save that leaves it out keeps what the file
      // holds, and `null` takes the key out so the sweep follows today's cadence again. Absence is the key's absence,
      // never a stored zero, which is what keeps a file this build never touched byte-identical.
      ...sweepProfileNext(profile, sweepPatch),
      // The daily clock: a save that names the list writes the reader's times (deduplicated and in order); a save
      // that leaves the key out keeps what the file holds, because a save writes the whole profile and a dropped
      // list is a stopped clock; null or an empty list clears it back to no daily clock.
      wakeTimes: patch.wakeTimes === undefined ? pickWakeTimes(profile.wakeTimes) : pickWakeTimes(patch.wakeTimes),
    };
    const promptFields = {
      prompt: next.prompt,
      promptBy: next.promptBy,
      promptAt: next.promptAt,
      promptFrom: next.promptFrom,
    };
    const body =
      rec.id === PRIMARY_ASSISTANT
        ? { ...promptFields, escalateTo: next.escalateTo, wakeEveryMinutes: next.wakeEveryMinutes, wakeTimes: next.wakeTimes, gatewayProfile: next.gatewayProfile, ...sweepFieldsFor(next) }
        : { settings: next.settings || {}, rules: next.rules || {}, ...promptFields, escalateTo: next.escalateTo, wakeEveryMinutes: next.wakeEveryMinutes, wakeTimes: next.wakeTimes, gatewayProfile: next.gatewayProfile, ...sweepFieldsFor(next) };
    const out = writeProfileFile(this.profilePathOf(rec), body);
    if (out.error) {
      this.journalAdd("profile-failed", rec.threadId, `could not write ${this.profilePathOf(rec)}: ${out.error}`);
      throw Object.assign(new Error(`could not write ${rec.name}'s settings: ${out.error}`), { code: "profile-write-failed" });
    }
    this.profiles.set(rec.id, next);
    if (patch.prompt !== undefined) {
      this.journalAdd(
        "profile",
        rec.threadId,
        next.prompt
          ? `${rec.name}: default role prompt saved (${next.prompt.length} chars) — it rides on every turn, including the first after a restart`
          : `${rec.name}: default role prompt cleared`,
      );
    }
    if (patch.escalateTo !== undefined) {
      this.journalAdd(
        "profile",
        rec.threadId,
        next.escalateTo.length
          ? `${rec.name}: escalation list ${next.escalateTo.join(" -> ")} (stored; nothing acts on it yet)`
          : `${rec.name}: escalation list cleared`,
      );
    }
    // The reader's own clock, named as the sentry reads it. A cleared interval says what still wakes the
    // assistant, because "no cadence" alone reads like a stopped queue.
    if (patch.wakeEveryMinutes !== undefined) {
      this.journalAdd(
        "profile",
        rec.threadId,
        next.wakeEveryMinutes > 0
          ? `${rec.name}: cadence saved - the sentry wakes it every ${next.wakeEveryMinutes} minutes`
          : `${rec.name}: cadence cleared - no standing wake, and a queue that needs a person still wakes it`,
      );
    }
    // The daily clock, said as the sentry will read it: the local times, in order, and what each one does - the
    // sentence the pane's own line carries, so the journal explains the behaviour rather than only the value.
    if (patch.wakeTimes !== undefined) {
      this.journalAdd(
        "profile",
        rec.threadId,
        next.wakeTimes.length
          ? `${rec.name}: wake times saved - ${next.wakeTimes.join(", ")} local, once a day: the sweep interval goes back to its floor and the queue is read`
          : `${rec.name}: wake times cleared - no daily clock`,
      );
    }
    // Which gateway profile its turns run on, named the way the resolver will read it. The journal carries the
    // NAME only: a key never reaches this store, and the profile's own `.env` is the only place it lives.
    if (patch.gatewayProfile !== undefined) {
      this.journalAdd(
        "profile",
        rec.threadId,
        next.gatewayProfile
          ? `${rec.name}: gateway profile ${next.gatewayProfile} - resolved at use time, refused by name when it is not served`
          : `${rec.name}: gateway profile cleared - it runs on the listener's own profile`,
      );
    }
    // The sweep cadence, said as the sentry will read it: both bounds in minutes and the multiplier to two decimals.
    if (Object.keys(sweepPatch).length) {
      // A SAVED CADENCE TAKES EFFECT ON THE NEXT PASS. The interval in force was measured against the old bounds, so
      // it is dropped here rather than carried into a floor the reader has just moved: the next look runs on the
      // floor the file now holds, and nothing is measured against a sweep that ran under the old numbers.
      this.sweepInterval.delete(rec.id);
      this.sweepMark.delete(rec.id);
      // The defaults here are the module's constants (30 / 180): with nothing stored on this field the sentence
      // below says what a fresh install will run on, which is exactly what the reader saved into force.
      const bounds = sweepBounds(next);
      this.journalAdd(
        "profile",
        rec.threadId,
        `${rec.name}: sweep cadence saved - floor ${bounds.min} min, ceiling ${bounds.max} min, backoff ${bounds.backoff.toFixed(2)}` +
          ` (a sweep that starts work returns to the floor, and a message from the reader resets the window to the floor - it queues nothing)`,
      );
    }
    // The frame was the reader's own display choice; it is the PANEL's now (one `dockMode` in config.json), so this
    // route has nothing to journal about it, and a stale `dock` in a patch is ignored rather than written.
    this.emit();
    return { profile: this.profileMetaOf(rec.id), target: { id: rec.id, name: rec.name, threadId: rec.threadId } };
  }

  /**
   * RETIRE the per-assistant frame. Called by the General route that writes the panel's one `dockMode`: every
   * assistant's settings file loses the `dock` key a previous build may still carry, because a second copy of a
   * panel-wide choice is a value that can disagree with the panel — the exact thing the move exists to end.
   * Returns what each file held, so the route can name whose value was dropped; a file that held nothing but the
   * frame is deleted rather than left behind empty (lib/assistant/profile.js `dropLegacyDock`).
   */
  retireDockField() {
    const dropped = [];
    for (const rec of this.assistants) {
      const res = dropLegacyDock(this.profilePathOf(rec));
      if (res.error) {
        this.journalAdd("profile-failed", rec.threadId, `could not drop the retired pane frame from ${this.profilePathOf(rec)}: ${res.error}`);
        continue;
      }
      if (!res.had) continue;
      dropped.push({ id: rec.id, name: rec.name, dock: res.had });
      this.journalAdd("profile", rec.threadId, `${rec.name}: the per-assistant pane frame (${res.had}) is retired — Settings → General draws the panel's one frame`);
    }
    this.dockLegacy = {};
    if (dropped.length) this.emit();
    return dropped;
  }

  // The record an id names, with #1 as the fallback: every caller that does not care about assistants (the sentry,
  // the restart resume) keeps meaning the first one without having to say so.
  assistantRecord(id = PRIMARY_ASSISTANT) {
    return findAssistant(this.assistants, String(id || "")) || findAssistant(this.assistants, PRIMARY_ASSISTANT);
  }

  /**
   * Resolve a Director's spelling of an assistant: `assistant-2`, `#2`, `2`, `Assistant #2`, or the record's own
   * name. Unlike `assistantRecord` this NEVER falls back to #1 — a typo in a QUEUE line must be refused, not filed
   * into Assistant #1's queue and reported as a success. Returns null when nothing answers.
   */
  assistantRef(ref) {
    const raw = String(ref || "").trim();
    if (!raw) return null;
    const exact = this.assistants.find((a) => String(a.id) === raw);
    if (exact) return exact;
    const numbered = /^(?:assistant\s*)?#?\s*(\d+)$/i.exec(raw);
    if (numbered) return this.assistants.find((a) => String(a.id) === `assistant-${Number(numbered[1])}`) || null;
    const lower = raw.toLowerCase();
    return this.assistants.find((a) => String(a.name || "").trim().toLowerCase() === lower) || null;
  }

  roleOf(record) {
    const rec = record || this.assistantRecord();
    return findRole(this.roles, rec?.roleId) || (rec?.id === PRIMARY_ASSISTANT ? findRole(this.roles, ASSISTANT_AGENT_MANAGER_ID) || this.roles[0] : null);
  }

  // A ROLE's own name — "Manager", not "Agent Manager" and not "Manager 1": the leading "Agent " is the fleet's
  // word for it and the number belongs to the assistant, so the detail's "Controlled by: Assistant #1 — Manager"
  // bullet reads one name and one role. `roleLabelOf` builds the numbered label ON TOP of this one, so the cell's
  // tooltip and the bullet can never disagree about what the role is called.
  roleNameOf(record) {
    const rec = record || null;
    if (!rec) return null;
    const role = this.roleOf(rec);
    return String(role?.name || "").replace(/^agent\s+/i, "").trim() || "Assistant";
  }

  // The label a reader sees for an assistant's ROLE — "Manager 1", "Manager 2" — never the raw id and never the
  // assistant's own name. It is `roleNameOf` plus the assistant's position among the assistants running that same
  // role. Assistant #1 is the first Manager, so the default owner's label reads "Manager 1" without anything being
  // stored; a role named "Reviewer" labels its team "Reviewer 1", "Reviewer 2". An id no record answers for falls
  // back to "Assistant N" so a stale owner is labelled rather than drawn as a blank cell.
  roleLabelOf(record) {
    const rec = record || null;
    if (!rec) return null;
    const base = this.roleNameOf(rec);
    const team = this.assistants.filter((a) => String(a.roleId || "") === String(rec.roleId || ""));
    const at = team.findIndex((a) => String(a.id) === String(rec.id));
    const n = at >= 0 ? at + 1 : Number(assistantNumber(rec.id)) || 1;
    return `${base || "Assistant"} ${n}`;
  }

  /**
   * Every assistant thread on the board: what the worker rules must skip, and what a plain reply must refuse.
   * The threads a hard restart left behind are included — they are still THIS assistant's turns, and a card on one of
   * them must never be counted as a worker's or be answered as one. `threadOf()` is the one that answers "where its
   * next turn runs"; this answers "which threads are not workers".
   */
  assistantThreads() {
    return this.assistants.flatMap((a) => [a.threadId, ...(Array.isArray(a.previousThreads) ? a.previousThreads : [])]).filter(Boolean);
  }

  isAssistantThread(thread) {
    return this.assistantThreads().includes(String(thread || ""));
  }

  threadOf(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    return rec ? rec.threadId : threadFor(id);
  }

  /**
   * Where an assistant's charter lives. #1's is the panel's own `charterFile` — the route, the file and the seed
   * are untouched — and an extra assistant's sits under `assistants/<id>/charter.md` beside it. Resolved from the
   * state directory every time rather than stored absolutely: a reader who moves their data directory takes every
   * assistant's charter with them.
   */
  charterPathOf(record) {
    const rec = record || this.assistantRecord();
    if (!rec || rec.id === PRIMARY_ASSISTANT) return this.charterFile;
    return path.join(path.dirname(this.charterFile), rec.charterRel || charterRelFor(rec.id));
  }

  // The text of one assistant's charter. #1 goes through `loadCharter` exactly as before; a copy that went missing
  // is re-made from its role rather than leaving that assistant with no long tier at all.
  charterTextFor(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec || rec.id === PRIMARY_ASSISTANT) return this.loadCharter();
    const file = this.charterPathOf(rec);
    if (!existsSync(file)) {
      const role = this.roleOf(rec);
      if (!role) return "";
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, role.charter);
        this.onLog(`assistant: ${file} was missing — re-seeded it from the ${role.name} role (${role.charter.length} chars)`);
        return role.charter;
      } catch (err) {
        this.onLog(`assistant: could not re-seed ${file} (${reasonOf(err)})`);
        return "";
      }
    }
    const out = readCharterFile(file, {});
    if (out.error) {
      this.onLog(`assistant: could not read ${file} (${out.error}) — that charter is empty this turn`);
      return "";
    }
    return out.text;
  }

  /**
   * Path, size, age and the cap for one assistant's charter. One read, so the numbers describe the same bytes.
   * #1's meta comes from the class's own `charterMeta()`; every other assistant's is read from ITS file through the
   * aliased helper. The method name is deliberately the same as the helper's — it is the per-assistant entry point the
   * rest of the class asks — and the alias above is what keeps the two apart.
   */
  charterMetaFor(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec || rec.id === PRIMARY_ASSISTANT) return this.charterMeta();
    const { text, ...meta } = charterMetaOf(this.charterPathOf(rec), { seeded: false });
    return meta;
  }

  charterPayloadFor(id = PRIMARY_ASSISTANT) {
    const meta = this.charterMetaFor(id);
    const rec = this.assistantRecord(id);
    return {
      ...meta,
      assistantId: rec?.id || null,
      name: rec?.name || null,
      text: String(this.charterTextFor(id) || ""),
    };
  }

  /**
   * Everything the Role tab needs for one assistant: which role it runs, the roles it can run, its own charter
   * (with the text — this is the one route that carries 20 KB, fetched when the tab opens, never on the poll), and
   * whether that text is still the role's own or an edit of it.
   */
  rolePayload(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const role = this.roleOf(rec);
    const charter = this.charterPayloadFor(rec.id);
    // One read for the three profile fields below, not three: they describe one file, and a preamble built from
    // two different reads of it is how a pane shows a prompt its own turn would not run on.
    const own = this.profileOf(rec.id);
    return {
      // `target`, not `assistant`: every route answers with the whole assistant STATE under that key, and a record
      // of the same name inside this payload would be silently overwritten by `{ ...payload, assistant: state() }`.
      target: { id: rec.id, name: rec.name, roleId: rec.roleId, threadId: rec.threadId },
      role: role ? { id: role.id, name: role.name, description: role.description } : null,
      roles: this.rolesList(),
      charter,
      // "You are running the role as written" and "you edited a copy" are different states, and only the second
      // one should offer re-adopting the role's text.
      sameAsRole: Boolean(role) && String(charter.text) === String(role.charter),
      // The field that is NOT the charter: the default role prompt this assistant runs on (saved here, read back on
      // every turn and after a restart). It travels with the pane's one read, so the box opens showing what is on
      // disk rather than an empty field the reader might overwrite. The two whitelists this payload used to carry
      // are gone — the SPAWN switch is the only gate, and a tree's owner is stamped at spawn.
      prompt: String(own.prompt || ""),
      // The standing wake the Role tab shows beside the remit: the interval is part of the job the role describes,
      // and the tab has to be able to say "wakes every 20 minutes" without a second read. 0 = no cadence.
      wakeEveryMinutes: pickWakeEvery(own.wakeEveryMinutes),
      // The Hermes gateway profile this assistant runs on: "" is the listener's own profile (the default base), and
      // any other value is a name the resolver checks against the live served set at use time. The pane that offers
      // the choice reads the names from lib/gateway-profile.js `servedProfiles`, never from a list kept here.
      gatewayProfile: pickGatewayProfile(own.gatewayProfile),
      profile: this.profileMetaOf(rec.id),
    };
  }

  // ONE role's own text, by id — what the Role tab reads when its picker moves. `rolePayload` above carries every
  // role's name, description and size but never their text (that is 20 KB per role on a read the poll would
  // repeat); this is the per-pick read that does carry it — the ROLE's prompt and charter, not an assistant's copy.
  // `mtime` is the role's own `updatedAt` in ms, which the editor sends back with Save so a role that moved under
  // the reader refuses the write instead of discarding it.
  roleCharterPayload(roleId) {
    const role = findRole(this.roles, String(roleId || ""));
    if (!role) throw Object.assign(new Error(`no such role: ${roleId}`), { code: "role-unknown" });
    const mtime = new Date(role.updatedAt || 0).getTime();
    return {
      role: roleMeta(role),
      text: String(role.charter ?? ""),
      prompt: String(role.prompt ?? ""),
      cap: CHARTER_MAX_CHARS,
      mtime: Number.isFinite(mtime) && mtime > 0 ? mtime : null,
    };
  }

  // The reader's save of ONE role from the Role tab: its name, the one line that says what it is for, the short
  // instruction its turns begin with, and the long charter — one write, because they describe one job. The cap and
  // the stale-save refusal are lib/roles.js's, the same two every role's charter has always had.
  saveRole({ roleId, name, description, prompt, text, expectMtime = null } = {}) {
    const role = writeRole(this.rolesFile, this.roles, String(roleId || ""), { name, description, prompt, charter: text }, { expectMtime });
    this.journalAdd("role", null, `${role.name} role saved (${role.charter.length} chars, ${role.prompt.length} prompt)`);
    this.emit();
    return { ...this.roleCharterPayload(role.id), roles: this.rolesList() };
  }

  // The reader's save of ONE assistant's charter. #1 keeps the route and the file it always had; any other
  // assistant's save goes through the same writer, so the 20,000-character cap and the stale-save refusal are the
  // same two refusals with the same two codes on every copy.
  //
  // WHOSE COPY IS A NAME, NEVER A GUESS. `assistantRecord` falls back to Assistant #1 for any id the roster does not
  // hold, and that fallback is how a save aimed at another assistant rewrote #1's charter (row 1209, 2026-12-18):
  // the route did not pass the id it was given, and the writer it reached would have resolved a typo to #1 anyway.
  // So this resolves the id EXACTLY: an id the roster does not hold is refused by name, and a save that names
  // nobody is refused too once there is more than one assistant to choose between, because an id-less replace has
  // no safe answer. #1 stays the answer for a panel that holds only #1, which is every legacy caller.
  //
  // `carryDurable` is the role-adoption path only. A role adoption replaces the role's words, and the assistant's
  // own moved-facts sections are not part of the role: they are memory a condensation moved out of ITS pad. They
  // are carried across the replacement above the changelog (lib/charter.js `carryDurableSections`). A reader's
  // own save is still a whole-file replacement, which is what the Charter tab's box promises.
  setCharterFor(id, text, by = "reader", { expectMtime = null, carryDurable = false } = {}) {
    const wanted = String(id ?? "").trim();
    if (!wanted && this.assistants.length > 1) {
      const names = this.assistants.map((a) => `${a.id} (${a.name})`).join(", ");
      throw Object.assign(
        new Error(
          `no assistant named - this panel holds ${this.assistants.length} assistants, so a charter save must name whose copy it replaces: ${names}`,
        ),
        { code: "assistant-unspecified" },
      );
    }
    const rec = wanted ? this.assistants.find((a) => a.id === wanted) : this.assistantRecord(PRIMARY_ASSISTANT);
    if (!rec) {
      throw Object.assign(new Error(`no such assistant: ${wanted} - no charter was written`), { code: "assistant-unknown" });
    }
    let body = String(text ?? "");
    if (carryDurable) {
      const current = rec.id === PRIMARY_ASSISTANT ? readCharterFile(this.charterFile).text : readCharterFile(this.charterPathOf(rec)).text;
      body = carryDurableSections(current, body);
    }
    if (rec.id === PRIMARY_ASSISTANT) return this.setCharter(body, by, { expectMtime });
    writeCharterFile(this.charterPathOf(rec), body, { expectMtime });
    this.journalAdd("charter", rec.threadId, `${rec.name}'s charter saved by ${by} (${body.length} chars)`);
    this.emit();
    return this.charterPayloadFor(rec.id);
  }

  // The reader picks a role for an assistant. `adopt` copies the role's charter into that assistant's own copy,
  // replacing the role's words - not the assistant's own moved-facts sections, which are carried across the
  // replacement (see setCharterFor's `carryDurable`). That is why the tab asks for it as its own press and the
  // server never infers it.
  pickRole(id, roleId, { adopt = false } = {}) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const role = findRole(this.roles, String(roleId || ""));
    if (!role) throw Object.assign(new Error(`no such role: ${roleId}`), { code: "role-unknown" });
    rec.roleId = role.id;
    writeAssistantsFile(this.assistantsFile, this.assistants);
    // A pick is a change of JOB, so a role that carries a standing wake hands it to this assistant if it has none.
    // `wakeEveryMinutes` is preserved on every save, so a reader's own number is never overwritten by a pick.
    this.ensureCadenceFor(rec, role);
    if (adopt) this.setCharterFor(rec.id, role.charter, "role picker", { carryDurable: true });
    this.journalAdd("role", rec.threadId, `${rec.name} now runs the ${role.name} role${adopt ? " — its charter was replaced with the role's" : ""}`);
    this.emit();
    return this.rolePayload(rec.id);
  }

  /**
   * Restart ONE assistant's turn context, and nothing else. A role change is exactly the change the panel's
   * session-scoped send records cannot see: the charter long tier is this assistant's OWN copy, so an unchanged file
   * would be withheld on the next turn under the NEW role's name. Dropping this id's three records — the charter's
   * send record, the board digest's signature and the queue digest's wake tick — makes that assistant's next turn the
   * first turn of a session again: the full charter (labelled with the role its record now carries), the full board
   * and the full queue. Another assistant's records are untouched, and the panel, the gateway and the sentry clock are
   * never restarted — this is a turn-context restart, not a process one.
   *
   * `cleared` names what was actually dropped so the reader is told what the press did; a fresh session has nothing
   * sent yet and says that instead of claiming a rebuild it did not need.
   */
  /** Backward-compatible view of Assistant #1's hourly sweep wake timestamps. */
  get wakes() {
    if (!this.wakesByAssistant) this.wakesByAssistant = new Map();
    let list = this.wakesByAssistant.get(PRIMARY_ASSISTANT);
    if (!list) {
      list = [];
      this.wakesByAssistant.set(PRIMARY_ASSISTANT, list);
    }
    return list;
  }

  set wakes(value) {
    if (!this.wakesByAssistant) this.wakesByAssistant = new Map();
    this.wakesByAssistant.set(PRIMARY_ASSISTANT, Array.isArray(value) ? value : []);
  }

  clearDynamicSendsFor(id) {
    if (!this.dynamicSends) return false;
    const prefix = `${String(id || PRIMARY_ASSISTANT)}|`;
    let deleted = false;
    for (const key of this.dynamicSends.keys()) {
      if (key.startsWith(prefix)) {
        this.dynamicSends.delete(key);
        deleted = true;
      }
    }
    return deleted;
  }

  restartRole(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const role = this.roleOf(rec);
    const cleared = [];
    if (this.charterSends.delete(rec.id)) cleared.push("charter");
    this.clearDynamicSendsFor(rec.id);
    if (this.boardSigs.delete(rec.id)) cleared.push("board");
    if (this.queueWakeTicks.delete(rec.id)) cleared.push("queue");
    const roleName = role?.name || "(none)";
    const sent = cleared.length ? ` (${cleared.join(", ")} sent in full again)` : " (nothing had been sent yet this session)";
    this.journalAdd("role-restart", rec.threadId, `${rec.name}: turn context restarted — its next turn is built from the ${roleName} role${sent}`);
    this.emit();
    return {
      target: { id: rec.id, name: rec.name, roleId: rec.roleId, threadId: rec.threadId },
      role: role ? { id: role.id, name: role.name } : null,
      cleared,
      live: this.assistantLive(rec.id),
    };
  }

  /**
   * HARD RESTART of ONE assistant: it leaves the thread it has been carrying and starts a fresh one.
   *
   * The mechanism is the thread id, because the thread id IS the gateway's session id: `Jobs.create` posts
   * `session_id: thread`, so this assistant's next turn asks for a session that does not exist yet — no history, no
   * carried conversation — and the panel starts drawing that thread's card from scratch. The old thread is remembered
   * in `previousThreads` (the message board and the ownership reads keep naming its turns as this assistant's), and
   * nothing is deleted: its transcript, queue, watches, charter, rules, settings and alerts all stay.
   *
   * The three session-recall records are dropped too, so the first turn of the new session is a first turn in every
   * sense — the full charter, the full board and the full queue. No other assistant's thread or recall is touched, and
   * the panel and the gateway are never restarted.
   *
   * A live turn blocks it: moving the thread under an executing run would orphan that run on a thread nothing will
   * read again, so the caller gets `assistant-live` and can stop the turn first.
   */
  hardRestart(id = PRIMARY_ASSISTANT, { by = "reader" } = {}) {
    const wanted = String(id || PRIMARY_ASSISTANT);
    // An EXACT record, not `assistantRecord()`: that one falls back to #1, so a typo in an id would hard-restart the
    // assistant the reader did not name.
    const rec = findAssistant(this.assistants, wanted);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${wanted}`), { code: "assistant-unknown" });
    if (this.assistantLive(rec.id)) {
      throw Object.assign(
        new Error(`${rec.name} has a turn still running — stop it first; a hard restart never moves the thread under a live run`),
        { code: "assistant-live" },
      );
    }
    const base = threadFor(rec.id);
    const previous = String(rec.threadId || base);
    const gen = threadGenOf(previous, base) || 1;
    // Every thread any assistant has used is taken. A generation is chosen, never assumed free: the same id may be a
    // leftover of an earlier restart, or a hand-edited record's.
    const taken = new Set(this.assistants.flatMap((a) => [a.threadId, ...(Array.isArray(a.previousThreads) ? a.previousThreads : [])]));
    let g = gen + 1;
    let next = restartedThreadFor(base, g);
    while (taken.has(next) && g < gen + 100) {
      g += 1;
      next = restartedThreadFor(base, g);
    }
    const before = { threadId: rec.threadId, previousThreads: Array.isArray(rec.previousThreads) ? rec.previousThreads.slice() : undefined };
    rec.threadId = next;
    rec.previousThreads = [previous, ...(Array.isArray(rec.previousThreads) ? rec.previousThreads : [])]
      .filter((t, i, arr) => t && t !== next && arr.indexOf(t) === i)
      .slice(0, 5);
    try {
      writeAssistantsFile(this.assistantsFile, this.assistants);
    } catch (err) {
      // The record is the source the next turn reads, so a failed write puts it back: an in-memory move with no file
      // behind it would evaporate on the next boot and read as a press that undid itself.
      rec.threadId = before.threadId;
      if (before.previousThreads) rec.previousThreads = before.previousThreads;
      else delete rec.previousThreads;
      throw err;
    }

    const cleared = [];
    if (this.charterSends.delete(rec.id)) cleared.push("charter");
    this.clearDynamicSendsFor(rec.id);
    if (this.boardSigs.delete(rec.id)) cleared.push("board");
    if (this.queueWakeTicks.delete(rec.id)) cleared.push("queue");
    const sent = cleared.length ? ` (${cleared.join(", ")} sent in full again)` : "";
    this.journalAdd(
      "hard-restart",
      next,
      `${rec.name}: hard restart by ${by} — thread ${previous} → ${next}; its next turn is the first turn of a new session${sent}. The panel and the gateway were not restarted.`,
    );
    this.emit();
    return {
      target: { id: rec.id, name: rec.name, threadId: next, previousThread: previous },
      cleared,
      keeps: ["queue", "watches", "charter", "rules", "settings", "alerts", "transcript"],
      panelRestarted: false,
      gatewayRestarted: false,
    };
  }

  /**
   * The standing wake a role hands its assistant, written only when that assistant has none. One field, one write,
   * and never a second timer: the sentry reads `wakeEveryMinutes` from the profile (see `checkCadence`). Assistant
   * #1's file carries only the profile fields (its knobs stay in assistant.json), so the body is branched the same
   * way `saveProfile` branches it — an extra assistant's settings and rules must survive this write.
   */
  ensureCadenceFor(rec, role) {
    if (!rec || role?.id !== ASSISTANT_DIRECTOR_ID) return false;
    const profile = this.profileOf(rec.id);
    if (pickWakeEvery(profile.wakeEveryMinutes)) return false;
    const next = { ...profile, wakeEveryMinutes: ASSISTANT_DIRECTOR_WAKE_MINUTES };
    const body =
      rec.id === PRIMARY_ASSISTANT
        ? { prompt: next.prompt, escalateTo: next.escalateTo, wakeEveryMinutes: next.wakeEveryMinutes, gatewayProfile: next.gatewayProfile }
        : { settings: next.settings || {}, rules: next.rules || {}, prompt: next.prompt, escalateTo: next.escalateTo, wakeEveryMinutes: next.wakeEveryMinutes, gatewayProfile: next.gatewayProfile };
    const out = writeProfileFile(this.profilePathOf(rec), body);
    if (out.error) {
      this.onLog(`assistant: could not write ${rec.name}'s profile (${out.error}) — it has no standing wake until the file is writable`);
      return false;
    }
    this.profiles.set(rec.id, pickProfile(body));
    this.journalAdd("role", rec.threadId, `${rec.name}: standing wake every ${ASSISTANT_DIRECTOR_WAKE_MINUTES} minutes (from the ${role.name} role)`);
    return true;
  }

  /**
   * A new assistant from a role: the next number, its own thread, its own RULES and its own COPY of the role's
   * charter. The copy is the whole point — two assistants on one role are two jobs with two memories, so editing
   * #2's charter must not change one byte of what #1 is told.
   */
  createAssistant({ roleId = "", name = "" } = {}) {
    const role = findRole(this.roles, String(roleId || "")) || this.roleOf(this.assistantRecord());
    if (!role) throw Object.assign(new Error("there is no role to create an assistant from"), { code: "role-unknown" });
    if (this.assistants.length >= ASSISTANT_MAX) {
      throw Object.assign(new Error(`this panel holds ${ASSISTANT_MAX} assistants already`), { code: "assistant-full" });
    }
    const rec = nextAssistantRecord({ assistants: this.assistants, role });
    if (String(name || "").trim()) rec.name = clip(String(name).trim(), 60);
    // Its rules are a COPY of the standing rules the reader has written so far, taken now and owned by this record
    // from here: a rule added to #2 later is #2's, and nothing this assistant does can move #1's list.
    this.seedRulesFor(rec);
    const file = this.charterPathOf(rec);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, role.charter);
    } catch (err) {
      const e = new Error(`could not write ${file}: ${reasonOf(err)}`);
      e.code = "charter-write-failed";
      throw e;
    }
    this.assistants.push(rec);
    writeAssistantsFile(this.assistantsFile, this.assistants);
    // The Director's job carries its own clock and its own prohibition, and both are written ONCE, as the
    // assistant's profile: `wakeEveryMinutes: 20` is what the sentry reads (there is no second timer), and
    // `spawn: "off"` is what makes "never start a worker" a gate rather than a sentence in a charter the model
    // might forget. Every other role keeps the profile it always had — none at all until the reader saves one.
    if (role.id === ASSISTANT_DIRECTOR_ID) {
      const seed = {
        settings: { spawn: "off" },
        rules: {},
        prompt: "",
        escalateTo: [],
        wakeEveryMinutes: ASSISTANT_DIRECTOR_WAKE_MINUTES,
      };
      const out = writeProfileFile(this.profilePathOf(rec), seed);
      if (out.error) {
        this.onLog(`assistant: could not write ${rec.name}'s profile (${out.error}) — it has no standing wake until the file is writable`);
      } else {
        this.profiles.set(rec.id, pickProfile(seed));
      }
    }
    // Its queue is seeded HERE, not left for the first write: every assistant has one file at the path the tab, the
    // wake directive and the digest read, and a store that only appears after the first task leaves "where is its
    // queue?" unanswered. loadQueues() does this for the assistants a boot finds; this is the same store for one the
    // reader creates while the panel is running. Best-effort like that pass — a read-only data directory must not
    // refuse a new assistant.
    try {
      this.writeQueue(this.queuePathOf(rec), [], 1);
    } catch (err) {
      this.onLog(`assistant: could not seed ${rec.name}'s queue (${reasonOf(err)}) — it starts when the first task does`);
    }
    // Its pad, seeded ONCE from Assistant #1's current notes: the text every assistant used to share is what this
    // one starts from, and `seedNotesFile` never overwrites a file that exists. From here the pad is this
    // assistant's own — a NOTE in #2's turn lands only in it.
    try {
      const pad = seedNotesFile(this.notesPathOf(rec), this.notes);
      if (pad.error) this.onLog(`assistant: could not seed ${rec.name}'s pad (${pad.error}) — it starts when the first NOTE lands`);
    } catch (err) {
      this.onLog(`assistant: could not seed ${rec.name}'s pad (${reasonOf(err)}) — it starts when the first NOTE lands`);
    }
    this.journalAdd(
      "assistant",
      rec.threadId,
      `created ${rec.name} from the ${role.name} role — thread ${rec.threadId}, its own charter at ${file.replace(/\\/g, "/")}`,
    );
    this.emit();
    return { created: rec, role: { id: role.id, name: role.name, description: role.description }, roles: this.rolesList() };
  }

  // One assistant's rules. #1's are the class's own list in assistant.json; the others keep theirs on their
  // record, because there is no second assistant.json and a rule list is three fields, not a store. The list's
  // decisions are ./assistant/rules.js's; these two are the record routing and the write-back.
  addRuleFor(id, text, by = "reader") {
    return addRuleForRecord(this, id, text, by);
  }

  removeRuleFor(id, ruleId) {
    return removeRuleForRecord(this, id, ruleId);
  }

  // ---- consolidation: the reader's grant, and the pass it lets run ------------------------------
  //
  // The reader grants it once on the assistant record; the assistant then runs ONE pass over its list, its charter
  // and its role prompt. The rule-level refusals are ./assistant/consolidate.js's; this section is the grant, the
  // snapshot the pass must write before anything else, and one write per store after it.

  /** Where a pass's BEFORE snapshot lands: `<logsDir>/rule-consolidations`, beside the pass it makes reversible. */
  consolidationDir() {
    const base = this.config?.logsDir || path.dirname(this.file);
    return path.join(base, CONSOLIDATION_DIR);
  }

  /** The reader's grant on one assistant, in the shape the page and the route read. */
  consolidationGrantFor(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    return grantOf(rec);
  }

  /**
   * The reader's grant, on or off. Stamped `by: "reader"` so a pass can tell a granted record from a hand-edited
   * one, and journaled because a standing permission changing is exactly what the long tier is for.
   */
  setConsolidationGrant(id = PRIMARY_ASSISTANT, granted = false) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const before = grantOf(rec);
    const after = granted ? grantConsolidation(rec, { at: nowIso() }) : revokeConsolidation(rec);
    writeAssistantsFile(this.assistantsFile, this.assistants);
    this.journalAdd(
      "rule",
      rec.threadId,
      granted
        ? `${rec.name}: the reader granted rule consolidation - a pass may merge, drop, move a rule into the charter and set the role prompt until it is taken back`
        : `${rec.name}: the reader took the consolidation grant back - a pass may no longer write`,
    );
    this.emit();
    return { ...after, changed: before.granted !== after.granted };
  }

  /**
   * One consolidation pass. `dryRun` validates and reports without writing anything, which is what the reader sees
   * before applying a plan; a real pass writes the snapshot FIRST, then one write per store, then the journal.
   *
   * The grant is read here rather than handed in, so a caller cannot pass `granted: true` around the reader's
   * answer: the only door onto a write is a record carrying `consolidate: { by: "reader" }`.
   *
   * @returns the report plus the new values, and the snapshot path a real pass wrote.
   */
  consolidateRulesFor(id = PRIMARY_ASSISTANT, { plan, dryRun = false } = {}) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const rules = this.rulesFor(rec.id);
    const charter = String(this.charterTextFor(rec.id) || "");
    const own = this.profileOf(rec.id);
    const at = nowIso();
    const granted = grantOf(rec).granted;
    const out = consolidatePlan({ rules, charter, prompt: own.prompt || "", promptBy: own.promptBy || null, plan, granted, dryRun, at });
    if (dryRun) {
      return { dryRun: true, snapshot: null, rules: out.rules, prompt: out.prompt, ...out.report };
    }
    // 1. THE SNAPSHOT, before any write. A pass that cannot be undone is a pass that does not run.
    const snap = snapshotConsolidation({
      dir: this.consolidationDir(),
      assistantId: rec.id,
      at,
      rules,
      charter,
      prompt: own.prompt || "",
      promptBy: own.promptBy || null,
      plan,
    });
    // 2. The list, one write: #1's store through the class's debounced writer, an extra assistant's own record.
    if (rec.id === PRIMARY_ASSISTANT) {
      this.rules = out.rules;
      this.persist();
    } else {
      rec.rules = out.rules;
      writeAssistantsFile(this.assistantsFile, this.assistants);
    }
    // 3. The charter: the entries a `charter` op moved, then one summary naming the counts and the snapshot. Both
    //    are built in memory and written once, and a full charter refuses the summary rather than losing an entry.
    const summary =
      `rule consolidation: kept ${out.report.counts.kept}, rewritten ${out.report.counts.rewritten}, ` +
      `merged ${out.report.counts.merged}, dropped ${out.report.counts.dropped}, ` +
      `moved to the charter ${out.report.counts.chartered}, absorbed into the role prompt ${out.report.counts.prompted}; ` +
      `${out.report.before.rules} rules before, ${out.report.after.rules} after; snapshot ${String(snap.path).replace(/\\/g, "/")}`;
    const appended = appendEntry(out.charter, summary, { at: new Date(at), by: "panel", kind: "rules" });
    const nextCharter = appended === out.charter ? out.charter : appended;
    if (nextCharter !== charter) writeCharterFile(this.charterPathOf(rec), nextCharter);
    if (appended === out.charter) {
      // The summary is idempotent too. A pass that changed nothing writes no second line, and that is not a cap
      // refusal: only text the charter does NOT hold is a full-charter loss.
      const held = entryPresent(out.charter, summary);
      this.journalAdd(
        held ? "charter-duplicate" : "charter-full",
        rec.threadId,
        held
          ? "the consolidation summary was not written: the charter already holds it"
          : "the consolidation summary was not written: the charter is at its cap",
      );
    }
    // 4. The role prompt, through the profile writer, stamped as the assistant's own (the refusal that protects a
    //    reader's prompt is what makes that stamp matter).
    if (out.prompt !== (own.prompt || "")) {
      this.saveProfile(rec.id, { prompt: out.prompt, promptBy: "assistant", promptAt: out.promptAt, promptFrom: out.promptFrom });
    }
    // 5. The journal: one line per op, then the pass and its snapshot.
    for (const op of out.report.ops) {
      this.journalAdd(
        "rule",
        rec.threadId,
        `${rec.name}: consolidation ${op.op} ${op.ids.join(", ")}${op.id && op.id !== op.ids[0] ? ` -> ${op.id}` : ""}`,
      );
    }
    this.journalAdd(
      "rule",
      rec.threadId,
      `${rec.name}: consolidation pass wrote ${out.report.after.rules} rules (${out.report.before.rules} before), charter ${out.report.charterChars} chars, prompt ${out.report.promptChars} chars; snapshot ${String(snap.path).replace(/\\/g, "/")}`,
    );
    this.emit();
    return { dryRun: false, snapshot: snap.path, rules: out.rules, charter: nextCharter, prompt: out.prompt, ...out.report };
  }

  /** A new role, copied from an existing one (or from the text handed in), for the picker to offer. */
  createRole({ name, description = "", prompt = "", from = "", charter = "" } = {}) {
    const role = createRole(this.rolesFile, this.roles, { name, description, prompt, from, charter });
    this.journalAdd("role", null, `created the ${role.name} role (${role.charter.length} chars)`);
    this.emit();
    return { role: roleMeta(role), roles: this.rolesList() };
  }

  // What the page shows for every assistant: who it is, the role it runs, its own thread, its own rules, and the
  // size of its own charter. Never the charter TEXT — a 20 KB body re-sent on every board event is a cost nobody
  // asked for; the Role tab fetches the one it is looking at.
  assistantList(primaryCharter = null) {
    const primary = primaryCharter || this.charterMeta();
    return this.assistants.map((rec) => ({
      id: rec.id,
      name: rec.name,
      roleId: rec.roleId,
      roleName: this.roleOf(rec)?.name || "",
      // The role label the row and the detail line read — "Manager 1", never the raw `assistant-1`. Additive: an
      // entry gains a field and moves nothing, and the page resolves an owner id through this list rather than
      // string-matching an id into a sentence.
      roleLabel: this.roleLabelOf(rec),
      threadId: rec.threadId,
      // WHEN THIS RECORD WAS BORN (row 1325). The id and the thread are both derived from the assistant's NUMBER, so
      // an assistant deleted and created again under the same number re-takes both: this stamp is the only thing on
      // the roster that tells the new record from the old one, and the page's reply-history scope suffixes its key with
      // it (public/app.js `assistantHistoryScope`). A record written before it was stored answers null, and the page
      // keeps the key it has always used for that record.
      createdAt: rec.createdAt || null,
      // What this assistant used to run on, newest first: a hard restart moves it to a fresh thread and this is how
      // the pane can say "was panel-assistant" without the page keeping its own history.
      previousThreads: Array.isArray(rec.previousThreads) ? rec.previousThreads.slice() : [],
      rules: this.rulesFor(rec.id),
      // The reader's consolidation grant, so the tab can draw the switch from the same read as the list: a page
      // that guessed it would show "Apply" on a record no pass may write.
      consolidate: grantOf(rec),
      charter: rec.id === PRIMARY_ASSISTANT ? primary : this.charterMetaFor(rec.id),
      // The standing wake, for the tab's own intro line: "it wakes every 20 minutes" is a fact about the assistant,
      // and the reader should not have to open the Role tab to learn it.
      wakeEveryMinutes: pickWakeEvery(this.profileOf(rec.id).wakeEveryMinutes),
      // The sweep cadence's three, drawn in the same box as the wake above because it is the same clock: `null` is
      // "follows today's cadence", which is what an assistant that never set one carries, and the pane says so
      // rather than inventing a number the reader would then have to save.
      ...sweepFieldsFor(this.profileOf(rec.id)),
      // The daily clock: the local times at which this assistant's sweep interval goes back to its floor and its
      // queue is read, once a day (queue row 1112). Always an array - an empty list is "no daily clock".
      wakeTimes: pickWakeTimes(this.profileOf(rec.id).wakeTimes),
      // Its settings file, its default role prompt's size and its two lists — metadata only, and only for an EXTRA
      // assistant: #1's own payload keeps the exact shape it had before any of this existed (its Role tab reads its
      // prompt and lists from the role route, which always carried per-assistant fields).
      ...(rec.id === PRIMARY_ASSISTANT ? {} : { profile: this.profileMetaOf(rec.id) }),
      live: this.summaries().some((j) => j.thread === rec.threadId && isLive(j)),
      // The queue file's mtime+size. The Queue tab keeps the view it last read beside this stamp and re-reads only when
      // it moves (public/queue-cards.js `queueStampOf`), which is what makes a row that went running appear on the next
      // frame instead of waiting out the pane's twenty-second clock. One stat per assistant per answer.
      queueStamp: this.queueStampOf(rec.id),
    }));
  }

  // ---- a link's task key, read at read time ----------------------------------------------------------------------
  //
  // A Links tab row stores WHICH assistant and WHICH row it refers to - never the owner's name, never the row's title
  // or state. Those are read here, from the queue file, on every GET of the links document, so a rename or a finished
  // row is never answered from a stale copy. Both helpers are READ ONLY; nothing in them writes a queue or a link.

  /**
   * The ids of the assistants whose queue holds a row with this number, in roster order. A task id is per assistant,
   * so two (or none) is a real answer and the derivation rule refuses to choose between them.
   * @returns {string[]}
   */
  taskHolders(taskId) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return [];
    const out = [];
    for (const rec of this.assistants || []) {
      let tasks = [];
      try {
        tasks = readQueueFile(this.queuePathOf(rec)).tasks;
      } catch {
        continue;
      }
      if (tasks.some((t) => Number(t.id) === id)) out.push(String(rec.id));
    }
    return out;
  }

  /**
   * The owner of one task, as the reader's surfaces draw it: the assistant's own name and numbered role label, and the
   * row's title and state when it is still in the queue. `found: false` means the assistant is on the board but the row
   * is GONE - a real state (a row deleted by hand, a queue replaced) in which the link keeps its id and loses its
   * owner claim. A null answer means the assistant itself is no longer on the board.
   * @returns {{assistantId:string, name:string, label:string, found:boolean, title:string, state:string}|null}
   */
  taskOwnerOf(assistantId, taskId) {
    const own = String(assistantId || "").trim();
    const rec = (this.assistants || []).find((a) => String(a.id) === own);
    if (!rec) return null;
    const id = Number(taskId);
    let task = null;
    if (Number.isFinite(id) && id > 0) {
      try {
        task = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === id) || null;
      } catch {
        task = null;
      }
    }
    return {
      assistantId: String(rec.id),
      name: String(rec.name || rec.id),
      label: String(this.roleLabelOf(rec) || ""),
      found: Boolean(task),
      title: task ? String(task.title || "") : "",
      state: task ? String(task.state || "") : "",
    };
  }

  // ---- what the page sees ---------------------------------------------------------------------

  // THE ASSISTANT'S STATE, BUILT FROM ONE JOB LIST (queue row 1692). The body below is unchanged and is now
  // `boardState()`; what this adds is the frame a board pass hands in. A snapshot build has already built the run
  // cards for its own jobs pane, and the state needs the same cards four times over (the roster's `live` flag,
  // `assistantLive`, and the digest's items and head) - four whole-list builds per board frame, each one a summary per
  // card and a stat per summary. Handing the pass's own list in makes it one, and `withBoardSummaries` restores the
  // instance when the call returns, so a later read (a route, an `emit()`, a turn) builds its own list as before.
  // A caller with no list to offer calls state() exactly as it always did.
  state({ jobs: summaries = null } = {}) {
    return this.withBoardSummaries(summaries, () => this.boardState());
  }

  boardState() {
    const now = Date.now();
    const cut = now - 3600_000;
    // The wake budget the page reads, filtered into a LOCAL: `wake()` prunes this list the same way before it
    // checks the budget, and it is the only thing that ever adds to it, so pruning here again bought nothing
    // and cost the page's own getter its read-only contract - a caller that only wanted a snapshot moved the
    // state the next budget check saw.
    const wakes = this.wakes.filter((t) => t > cut);
    // #1's charter is read once and shared by the two fields below that describe it (the charter row the old tab
    // reads and the assistant's own entry in the list) — one stat and one read, not two of each per board event.
    const charterMeta = this.charterMeta();
    return {
      // The thread #1's turns run on NOW: the fixed id until a hard restart moves it, and the new one after — the
      // page's fallback for "which thread is the board's own assistant" has to follow the record, not the spelling.
      thread: this.threadOf(PRIMARY_ASSISTANT),
      // Which assistant this class's own sentry and turns belong to: the first one. The list below is every
      // assistant the float can show; only #1 has a sentry, a scratchpad and a journal behind it.
      assistantId: PRIMARY_ASSISTANT,
      enabled: this.settings.enabled,
      settings: this.settings,
      // Every OTHER assistant's settings, resolved from its own file. #1's stay under `settings` above — the key,
      // the shape and the values every existing caller reads — so the first assistant's payload gains a key and
      // moves nothing. Omitted entirely on a panel that has only Assistant #1, which is what keeps a single-assistant
      // panel's `/api/assistant` answer byte-identical to the one it gave before any of this existed.
      ...(this.assistants.some((a) => a.id !== PRIMARY_ASSISTANT)
        ? { assistantSettings: Object.fromEntries(this.assistants.filter((a) => a.id !== PRIMARY_ASSISTANT).map((a) => [a.id, this.settingsFor(a.id)])) }
        : {}),
      ruleDefs: RULE_DEFS,
      escalations: ESCALATIONS,
      autonomy: AUTONOMY,
      spawnModes: SPAWN_MODES,
      // The command audit's three modes, so the Settings row renders the same list the server validates against.
      commandAuditModes: COMMAND_AUDIT_MODES,
      // Which pane owns each knob, from the one table that decides it (lib/assistant/config.js). The Watchdog tab and
      // an assistant's Settings tab are drawn from THIS, so the split cannot drift from the store: a key the page
      // rendered in both panes would be two controls for one value. `settings` itself is untouched - #1's payload
      // gains a key here and moves nothing.
      settingScope: SETTINGS_SCOPE,
      // Each assistant's escalation list, from its own file. Stored and ordered; nothing reads it yet, so it changes
      // no wake and hands nothing over. An empty list is the normal state and is drawn as one.
      escalateTo: Object.fromEntries(this.assistants.map((a) => [a.id, (this.profileOf(a.id).escalateTo || []).slice()])),
      // Each assistant's Hermes gateway profile, from its own file. "" is the listener's own profile (the default
      // base). Nothing is resolved here on purpose: whether a stored name is served is answered at use time by
      // lib/gateway-profile.js from the live `gateway_state.json`, so this payload can never carry a stale roster.
      gatewayProfile: Object.fromEntries(this.assistants.map((a) => [a.id, pickGatewayProfile(this.profileOf(a.id).gatewayProfile)])),
      // THE RETIRED PER-ASSISTANT FRAME, and only until the migration has run. The pane's frame is the PANEL's own
      // setting now (`settings.dockMode`, out of config.json), and the page reads that one key for every
      // assistant's pane. This map is what a file written by the older build still carries — what the page's
      // one-time migration reads — and it is empty on a panel that never had one and for ever after the General
      // route has written the panel key (`retireDockField`).
      dock: { ...(this.dockLegacy || {}) },
      // The aggressive-mode toggle: whether the profile is holding the settings, which controls it holds,
      // and how many saved values a switch-off will put back (and how many absent keys it will delete).
      aggressive: this.aggressiveState(),
      // Assistant #1's standing rules, and only ever #1's: this field is the store's own array, unchanged since the
      // list became per-assistant, so a reader that asks the STATE READ for "the rules" gets one assistant's answer
      // for every id. Each assistant's own list rides on its record below (`assistants[].rules`, from `rulesFor`), and
      // the assistant-scoped READ a script or a tab can call without walking the roster is GET /api/state/rules
      // ?assistantId=<id> (routes/state.js, queue row 1592) - the same objects, sliced out of this frame.
      rules: this.rules,
      // Every watch, each with the assistant it belongs to RESOLVED for this answer. The resolution is a read, not
      // a write: a legacy record with no owner is still stored exactly as it was (see `watchOwnerOf`), and the page
      // groups the Watches tab on this field. #1's own records gain the field here too — one list, one owner per
      // row, is what lets the tab say whose watch it is instead of guessing from the thread.
      watches: this.watches.map((w) => ({ ...w, assistantId: this.watchOwnerOf(w) })),
      notes: this.notes,
      // The pad cap, so the Pad tab can say "n/1,200" without a second copy of the number in public/.
      notesCap: NOTES_CAP,
      // The per-note cap and every line's own length, so the Pad tab can draw the number BESIDE each note and not
      // only the pad's total. Same helper and same constant that clipped the line (lib/assistant/notes-file.js).
      noteCap: NOTE_LINE_CAP,
      noteLines: noteLines(this.notes),
      charter: charterMeta,
      // The role library and the assistants that run from it. Metadata only: a charter is up to 20 KB and the board
      // repaints on every event, so the Role tab fetches the text of the one it is showing.
      roles: this.rolesList(),
      assistants: this.assistantList(charterMeta),
      // Every open alert, each with the assistant it belongs to RESOLVED for this answer — the same shape the watches
      // list above uses. A record fired since the split already says so; a legacy one has no stamp, and the resolution
      // is a READ (`alertOwnerOf`): the store keeps exactly what it holds, and the page can filter on one field
      // without guessing from the thread or from the spawn card's own ask. A watchdog alert is ONE row on the page
      // of the assistant that owns the run; Assistant #1's page keeps a ledger TURN for it only when no owner was
      // resolved, the owner is switched off, or the owner escalates (`announceWatchdog`), so no record is drawn
      // twice in one pane.
      alerts: this.alerts
        .filter((a) => a.status === "open")
        .sort((a, b) => String(b.at).localeCompare(String(a.at)))
        .map((a) => ({ ...a, assistantId: this.alertOwnerOf(a) })),
      // Spawn cards are counted apart from that list. They are the reader's own pending act rather than a
      // notice — one press either cuts a worktree or does nothing — and a card that never became a worker is
      // invisible everywhere else on the board, so it gets its own number on its own badge.
      spawnCards: this.spawnCardState(),
      journal: this.journal.slice(-40).reverse(),
      running: this.assistantLive(),
      // The panel shows this instead of guessing: a sentry whose clock has stopped is otherwise
      // indistinguishable from a board with nothing wrong on it.
      health: {
        timerAlive: Boolean(this.timer),
        lastTickAt: this.lastTickAt || null,
        everySeconds: Math.max(2, num(this.settings.seconds, 5)),
        resumed: Boolean(this.resumedTurn),
      },
      // The SWEEP budget, named for what it covers: this is the class the hourly cap may refuse, and the page says so
      // ("sweep wakes / hour") so nobody reads it as a cap on events.
      sweeps: { lastHour: wakes.length, limit: this.settings.maxWakesPerHour },
      wakePending: this.pendingWake.length,
      digest: this.digest(),
      // Whether this gateway build can deliver a `clarify` question at all. The assistant's own turns
      // and every worker the panel starts post through the same body (`Jobs.create`), which tells a run
      // to ask in prose once a refusal has been observed — so the page can say WHY the board's agents
      // ask in prose instead of drawing a box that can never appear. null = nothing observed yet.
      clarify: this.jobs?.clarify?.state?.() || null,
      at: now,
    };
  }

  emit() {
    this.roundNameIndex.syncRoster();
    this.onEvent({ type: "assistant", assistant: this.state() });
  }

  // The message board between this assistant and the agents — what it sent them and what they sent back.
  // A read, built per request from the two stores this panel already keeps (the job store and the
  // assistant's own journal), so there is no second log to drift from the first and nothing to prune: an
  // entry's own timestamp decides the window. The merge, the fold and the caps live in
  // ./assistant/messages.js; this method is only what those need from this object.
  messages({ days = MESSAGE_WINDOW_DAYS, cap = MESSAGE_CAP, textCap = MESSAGE_TEXT_CAP, now = Date.now() } = {}) {
    return buildMessages({
      summaries: typeof this.jobs?.list === "function" ? this.jobs.list() : [],
      // The store's own record, for the one field the summary drops: the run's `finalMessage`.
      records: (id) => (typeof this.jobs?.get === "function" ? this.jobs.get(id) : null),
      journal: this.journal,
      alerts: this.alerts,
      assistantThread: this.threadOf(PRIMARY_ASSISTANT),
      // Every assistant's own thread, for the group labels: an entry filed under `panel-assistant-2` is that
      // assistant's turn, not a worker's thread with an odd name. The threads a hard restart left behind stay in
      // the list — the transcript on them is still this assistant's, and its age is what makes the board readable.
      assistantThreads: this.assistantThreads(),
      // WHOSE message this is: the run's own stamp first (the assistant that started it), then the thread's owner,
      // then Assistant #1 — the order the split's brief states, and the same #1 fallback every other legacy read
      // uses. A stamp naming an assistant this panel does not hold is not an owner.
      ownerOf: (job, thread) => {
        const stamped = String(job?.assistantId || "").trim();
        if (stamped && this.assistants.some((a) => a.id === stamped)) return stamped;
        return this.assistantIdForThread(thread) || PRIMARY_ASSISTANT;
      },
      now,
      days,
      cap,
      textCap,
    });
  }

  /**
   * Every assistant's turns, searched - the header box's one read. The store is the same one `messages()` reads:
   * `Jobs.list()` for every turn it kept, and `Jobs.get()` for the `finalMessage` and the full `lines[]` the summary
   * drops. The matching, the escaped query and the cap's preference are ./assistant/search.js.
   *
   * THE CORPUS IS EVERY ASSISTANT, not the tab on screen. Each assistant's own thread (and any thread a hard restart
   * left behind) is searched into its own list and the lists are merged into one ordered index at query time
   * (`mergeAssistantHits`), so the answer can name the assistant on every hit and the page can switch tabs to the
   * one a press landed on. Nothing is written: the turns already live in one store, and this only reads the part of
   * it each assistant owns.
   *
   * `assistantId` narrows the same read to ONE assistant, which is what a deep link or a harness asks for; an id the
   * panel does not hold is refused rather than answered with #1's turns.
   */
  searchTurns({ query = "", scope = DEFAULT_SEARCH_SCOPE, limit = DEFAULT_SEARCH_LIMIT, assistantId = null } = {}) {
    const summaries = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
    const records = (id) => (typeof this.jobs?.get === "function" ? this.jobs.get(id) : null);
    const threadsOf = (rec) => [rec.threadId, ...(Array.isArray(rec.previousThreads) ? rec.previousThreads : [])].filter(Boolean);
    if (assistantId) {
      // `assistantRecord()` falls back to #1 for an unknown id, which is right for a legacy read and wrong here: a
      // search for an assistant this panel does not hold must be refused, not answered with #1's turns.
      const rec = findAssistant(this.assistants, String(assistantId));
      if (!rec) {
        const err = new Error(`no assistant ${assistantId}`);
        err.code = "assistant-unknown";
        throw err;
      }
      const one = { id: rec.id, name: rec.name, threads: threadsOf(rec) };
      return searchTurnsInStore({ summaries, records, assistants: [one], query, scope, limit });
    }
    const assistants = this.assistants.map((rec) => ({ id: rec.id, name: rec.name, threads: threadsOf(rec) }));
    return searchTurnsInStore({ summaries, records, assistants, query, scope, limit });
  }

  /**
   * One entry in the panel's journal. Every entry carries a STABLE id (`j<seq>`), persisted beside the list: a cut
   * pad line names the NOTE's entry in its marker, and the turn's notes block lists the ids, so the full text a
   * 200-character pad line could not hold can be fetched by name. The journal is ONE list (the store and the Pad
   * tab both read it), so one sequence is what makes `j42` resolve to exactly one entry; a per-assistant counter
   * would need the assistant to disambiguate every lookup.
   *
   * `cap` is the historical 500 characters by default. A NOTE passes `NOTE_TEXT_CAP` and `raw`, which keeps the
   * text exactly as the turn wrote it instead of collapsing its whitespace into what `clip` would hand back.
   * @returns {{ id: string, at: string, kind: string, thread: string|null, text: string }}
   */
  journalAdd(kind, thread, text, { cap = 500, raw = false } = {}) {
    const body = String(text ?? "");
    const id = `j${(this.journalSeq = (Number(this.journalSeq) || 0) + 1)}`;
    const entry = { id, at: nowIso(), kind, thread: thread || null, text: raw ? body.slice(0, Math.max(1, cap)) : clip(body, cap) };
    this.journal.push(entry);
    if (this.journal.length > JOURNAL_CAP) this.journal.splice(0, this.journal.length - JOURNAL_CAP);
    this.persist();
    return entry;
  }

  /**
   * Stamp an id on every journal entry that has none, and carry the counter forward. Called once at load: a file
   * written before ids existed still gets a stable, persisted id per entry (the reader's ask applies to the whole
   * journal, not only to entries written after the change). It never renumbers an entry that already has one, so a
   * second boot is a no-op and a marker written yesterday still resolves today.
   * @param {number} seq - the counter the file carried (0 for a file that predates ids).
   * @returns {number} the counter after adoption.
   */
  adoptJournalIds(seq = 0) {
    const numeric = (id) => {
      const m = /^j(\d+)$/.exec(String(id || ""));
      return m ? Number(m[1]) : 0;
    };
    let next = Math.max(Number(seq) || 0, ...this.journal.map((e) => numeric(e?.id)), 0);
    let changed = false;
    for (const entry of this.journal) {
      if (!entry || numeric(entry.id)) continue;
      entry.id = `j${(next += 1)}`;
      changed = true;
    }
    if (next !== (Number(this.journalSeq) || 0)) {
      this.journalSeq = next;
      changed = true;
    }
    if (changed) this.persist();
    return this.journalSeq;
  }

  /** The panel's own state URL, for the notes block to name: the default port when a test or a bare store has none. */
  panelStateUrl() {
    const port = Number(this.config?.port);
    return `http://127.0.0.1:${Number.isFinite(port) && port > 0 ? port : 7331}/api/state`;
  }

  // The panel's own base, for the ONE action that is a route instead of a marker: handing a file over
  // (`POST /api/deliverables`, said on the grammar line). The same loopback address `panelStateUrl` uses, because a
  // turn that can read the state can write a deliverable, and `authorised` never challenges a loopback request - so
  // the prompt needs no token and no port discovery.
  panelBaseUrl() {
    return this.panelStateUrl().replace(/\/api\/state$/, "");
  }

  // Milliseconds since the epoch on the injected clock (see the constructor). The spawn watchdogs are its only
  // readers: they are the two facts this module judges in minutes, and the two a test has to move.
  nowMs() {
    const t = Number(this.clock());
    return Number.isFinite(t) ? t : Date.now();
  }

  // An alert's `at`, on the same clock the watchdogs judge it by. Production reads Date.now either way; a test
  // that moves the clock moves the timestamp with it, so "two minutes old" means one thing in this module.
  atIso() {
    return new Date(this.nowMs()).toISOString();
  }

  // ---- the clock ----------------------------------------------------------------------------

  start() {
    if (this.timer) return;
    const every = Math.max(2, num(this.settings.seconds, 5)) * 1000;
    this.timer = setInterval(() => this.tick(), every);
    this.timer.unref?.();
    // A card whose deadline was recorded by an earlier process is armed again here, before the first pass:
    // the panel may boot with the sentry switched off, and a spawn card is the one thing that must not wait
    // for a clock the reader turned off.
    this.rearmSpawnWatches();
    // One pass shortly after boot, so a restart does not sit silent for a full interval while the
    // board already has something stuck in it.
    setTimeout(() => this.tick(), 2500).unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // The watchdog's half. `tick()` catches its own errors, but a cleared timer, a throw while scheduling or
  // a clock that silently stopped is invisible from inside — so the server calls this from its own interval,
  // outside the sentry, and it repairs instead of reporting. Cheap: a field read unless something is wrong.
  supervise() {
    if (!this.settings.enabled) return { timer: Boolean(this.timer), restarted: false, stale: false };
    const every = Math.max(2, num(this.settings.seconds, 5)) * 1000;
    let restarted = false;
    if (!this.timer) {
      this.start();
      restarted = true;
      this.journalAdd("watchdog", null, "the sentry clock was not running; restarted it");
    }
    const stale = this.lastTickAt > 0 && Date.now() - this.lastTickAt > Math.max(15_000, every * 3);
    if (stale) {
      this.journalAdd("watchdog", null, `the sentry had not ticked for ${minutes(Date.now() - this.lastTickAt)}; ran a pass`);
      this.tick();
    }
    // EVERY assistant's own turn is the one job the sentry never looks at — `evaluate()` skips every assistant
    // thread, not one. A hung turn is therefore worse than a hung worker: `assistantLive()` is true for it, so every
    // future wake for THAT assistant sits in `pendingWake` behind it. Each assistant's turn is judged at ITS OWN
    // quiet window and stopped when it has produced nothing for four of them; the queued wake goes out when the stop
    // lands. Scanning only Assistant #1's thread was how #2 and up could hang for ever with nobody to notice.
    // THE ONE EXEMPTION IS A QUESTION. Four quiet windows are evidence of a stall only when the turn has something
    // it could have said: a turn parked on the `clarify` tool's question or on an approval is silent by design - the
    // gateway only touches its own activity clock while it waits - so it produces no lines for as long as the reader
    // takes to answer, and stopping it is killing the card the reader is about to press. Such a turn is exempt and
    // its clock runs; what releases it is the answer, not a watchdog. A turn with NO open question is still stopped
    // exactly as before: the exemption is a wait a person can answer, never a licence to hang.
    let stalled = null;
    const stalledTurns = [];
    const stalledIds = new Set();
    const board = (() => {
      try {
        return this.jobs.list() || [];
      } catch {
        return []; // a store that cannot answer is a pass with nothing to judge, not a crash in the watchdog
      }
    })();
    for (const rec of this.roster()) {
      // EVERY live record on the thread, not the newest one (board stall, 2026-12-26). `board.find(...)` answered
      // one record per assistant - the first live one in a newest-first list - so a second live record on the same
      // thread (a turn the gateway lost, a settle that never landed, a record reloaded after a restart) was never
      // judged at all, and it kept `assistantLive()` true for ever behind the turn that was being watched.
      const mine = board.filter((j) => j && String(j.thread || "") === String(rec.threadId) && isLive(j));
      if (!mine.length) continue;
      const now = Date.now();
      const limit = Math.max(300_000, num(this.settingsFor(rec.id).quietSeconds, this.settings.quietSeconds) * 1000 * 4);
      const past = [];
      for (const turn of mine) {
        // A turn waiting on a PERSON is not a stall (see the comment above this loop). Its clock keeps running and
        // nothing else changes: a parked card is answered, resumed and settled by the same path every turn takes.
        if (awaitsPerson(turn)) continue;
        // A CARD PARKED ON AN UNSERVED PROFILE IS WAITING, NOT SILENT (row KEY-741984, 2026-12-27). Every request for
        // a parked run meets the prefix's 404 `profile_unknown` (lib/jobs.js `parkOnProfile`), so from the park's own
        // dim line the panel can hear nothing at all: sixteen quiet minutes then stopped the card the park had said
        // it would resume, which is the shape row 1555 found in its section 8 and left to this one. The reaper already
        // reads a park this way (`reapExempt`, row 1030), so this is the second reader of a fact the panel shipped
        // once, not a new rule. It is not immortality: the park's holder is the served set, and `sweepOrphanedRuns`
        // releases it with a line of its own, which is where this clock starts judging the card again; a card whose
        // run was accepted still carries the wall-clock cap `armAcceptedRun` armed, and a parked card has that run id.
        // A card with no run at all is never parked, and keeps the start clock's belt exactly as row 1555 pinned it.
        if (turn.profileHold) continue;
        const lastLine = (turn.lines || []).slice(-1)[0];
        // The turn's clock. A card with no line AND no readable start has nothing to measure: falling back to `now`
        // invented a fresh clock, so a hung turn read as busy for ever and the watchdog never fired. Such a card is left
        // unjudged (the pass has no fact to judge it by), never given a start it did not have.
        // THE START FALLBACK IS THE BELT FOR THE ONE CARD NOTHING ELSE ENDS (row KEY-741984, 2026-12-27). The stale
        // bound now judges a SILENCE (lib/stale-record.js `silentLiveTurn`), and a record that never spoke has no
        // silence to judge: `assistantLive()` holds it true for ever and `staleTurnsOf()` will not list it. A card
        // whose run was never accepted (written `starting` with no init line, lib/jobs/job-record.js) is therefore
        // stoppable here and nowhere else, so `startAt` stays the clock for the no-line turn rather than being
        // narrowed with the other readers. Do not replace it with `silentLiveTurn`: the test named after this belt in
        // test/assistant-stale-record.test.js then answers an empty `stalledTurns` and the card is unkillable.
        const lineAt = typeof lastLine?.at === "number" ? lastLine.at : Date.parse(lastLine?.at || "") || 0;
        const startAt = Date.parse(turn.startedAt || "");
        // THE CALL IN FLIGHT IS ITS OWN CLOCK (queue row 1569, board stall 2026-12-28).
        //
        // WHAT WAS WRONG. This clock is the last console line's age, and a console line is what a run SAYS. While a
        // tool works the gateway still says things - a `hermes.status` frame, a steer ack - and each one pushed this
        // clock forward, so a turn hung on a call that never returned read as "it just spoke" for as long as the
        // gateway kept talking. The record already carried the fact this rule needs (`j.inflight`, stamped by
        // `jobs.noteToolStart`, lib/jobs.js:6106) and no watchdog read it: the reaper does, but the reaper skips
        // every assistant thread (lib/jobs.js:1196), so the one job class whose stop this clock owns was the one
        // class with no second opinion.
        //
        // THE RULE. A call in flight is judged from its OWN start, never from the last line, and its allowance is
        // the call's (`callAllowanceMs`, lib/stale-record.js): four quiet windows when it declares no bound, its own
        // declared bound plus one stall window when it does. So `npm run test:full` at eighteen minutes and a
        // `timeout 1800 ...` build at forty minutes both survive, and a call that never returns is stopped at the
        // window instead of whenever the gateway stops talking. The tradeoff is stated at that function: an
        // UNBOUNDED call that legitimately runs past the window is still stopped.
        const call = callInFlight(turn);
        if (call) {
          const flight = Math.max(0, now - call.at);
          if (!(flight > callAllowanceMs(call, limit))) continue;
          past.push({ turn, quiet: flight, inFlight: call });
          continue;
        }
        if (!lineAt && !Number.isFinite(startAt)) continue;
        const quiet = now - (lineAt || startAt);
        if (!(quiet > limit)) continue;
        past.push({ turn, quiet });
      }
      if (!past.length) continue;
      const worst = past.reduce((a, b) => (b.quiet > a.quiet ? b : a), past[0]);
      if (!stalled) stalled = worst.turn.id;
      for (const { turn, quiet, inFlight } of past) {
        if (stalledIds.has(turn.id)) continue;
        stalledIds.add(turn.id);
        stalledTurns.push({ assistantId: rec.id, thread: rec.threadId, turnId: turn.id });
        this.journalAdd(
          "stalled",
          rec.threadId,
          `${rec.name || rec.id}'s turn ${turn.id} produced nothing for ${minutes(quiet)}; stopping it so the board is not blocked`,
        );
        // THE STOP THAT ACTUALLY STOPS (board stall, 2026-12-26). This line used to call `this.jobs.stop?.(id)`, and
        // the store has no such method: the optional chain swallowed it, so the watchdog journalled a stop every
        // pass and nothing on the board ever moved. `endRun` is the panel's own stop (the method POST /api/jobs/stop
        // reaches): it asks the gateway, tolerates its 404, salvages the run's files and settles the card here, which
        // is what releases the thread for the next turn.
        // The `why` names what the clock measured: a call that never came back, or a stream that said nothing.
        const why = inFlight
          ? `the ${inFlight.tool} call in flight for ${minutes(quiet)} with no result`
          : `nothing on the run's stream for ${minutes(quiet)}`;
        const stopped = this.jobs.endRun
          ? this.jobs.endRun(turn.id, { by: "watchdog", why })
          : this.jobs.stop?.(turn.id);
        Promise.resolve(stopped).catch((err) =>
          this.journalAdd("stalled", rec.threadId, `could not stop turn ${turn.id}: ${String((err && err.message) || err)}`),
        );
      }
      this.wake(
        `your last turn produced nothing for ${minutes(worst.quiet)} and was stopped - say where it had got to, and whether anything on the board needs a look now`,
        null,
        "resume",
        // The turn that stalled is THIS assistant's, so the resume is addressed to it; the ladder still moves it if
        // that assistant's last run reads failed by the time it is queued.
        { assistantId: rec.id },
      );
    }
    return { timer: Boolean(this.timer), restarted, stale, stalled, stalledTurns };
  }

  // A restart is the one moment nothing else notices: `jobs.load()` leaves a live card running until the gateway
  // has been asked, and the sentry only ever looks at *worker* threads. So on boot — and again once the boot
  // reconcile has an answer — if the assistant died mid-thought, wake it once with that fact. A clean restart (its
  // last turn finished) costs nothing, and a card still waiting for the gateway does not spend the one resume.
  resumeAfterRestart() {
    if (!this.settings.enabled || this.resumed) return null;
    // The thread #1's turns run on NOW: after a hard restart the old thread's interrupted card is history, and
    // resuming it would wake the assistant about work it has deliberately left behind.
    const thread = this.threadOf(PRIMARY_ASSISTANT);
    const mine = this.jobs.list().filter((j) => j.thread === thread);
    // `list()` is newest-first on this board (the store sorts for the page), so the newest turn is found by
    // its clock, not by its position — taking the last element picked the oldest turn and resumed nothing.
    const last = mine.reduce((a, b) => (!a || Date.parse(b.startedAt || 0) > Date.parse(a.startedAt || 0) ? b : a), null);
    // `running` is not a verdict: a restored card waiting for the gateway may still come back re-attached. Do not
    // spend the one resume on it — the post-reconcile call asks again, and only a settled `interrupted` wakes.
    if (!last || last.status !== "interrupted") return null;
    this.resumed = true;
    const age = minutes(Date.now() - Date.parse(last.startedAt || ""));
    this.resumedTurn = last.id;
    this.journalAdd("resumed", thread, `the panel restarted while turn ${last.id} was running${age ? ` (started ${age} earlier)` : ""}`);
    this.wake(
      `the panel restarted while your last turn was still running${age ? ` (started ${age} earlier)` : ""} — say where you had got to, and whether anything on the board needs a look now that it is back`,
      null,
      "resume",
    );
    return last.id;
  }

  // The single wake a restart fires. The panel's own action and a restart the panel merely noticed
  // both come through here, so a restart is one thought on the board rather than one per interrupted
  // run. The completion payload of everything it interrupted rides in the text. The `interrupted`
  // rule is left to file its own alert, but its terminal claim is taken first, so the same finish
  // cannot wake the board a second time.
  async wakeAfterRestart(interrupted = [], { target = "gateway", proof = null, reason = "", requested = null, detected = false, recordId = null, reattached = [] } = {}) {
    if (!this.settings.enabled) return null;
    const list = (interrupted || []).filter(Boolean);
    // Runs the restart cut the panel off from that the gateway STILL HAD: the boot reconcile re-attached to
    // them, so their cards are running again and their outcomes arrive on their own. They are not interrupted
    // turns, and a wake that stayed silent about them would read as if they had vanished.
    const resumedList = (reattached || []).filter(Boolean);
    const ids = list.map((j) => String(j.id || "")).filter(Boolean).sort();
    const key = `restart|${target}|${ids.join(",")}|${proof?.runId || ""}`;
    if (this.restartWakes.has(key)) {
      this.journalAdd("restart-resume", null, "the same restart was already reported — not a second wake");
      return null;
    }
    for (const j of list) this.terminalClaim(j.thread, terminalKey(j));
    this.restartWakes.add(key);
    if (this.restartWakes.size > 25) this.restartWakes = new Set([...this.restartWakes].slice(-25));
    const lines = [];
    lines.push(
      detected
        ? `restart — the ${target} restarted and this panel did not ask for it${reason ? `: ${clip(reason, 160)}` : ""}`
        : `restart — the ${target} was restarted from this panel${requested ? ` (${requested})` : ""}${reason ? `: ${clip(reason, 160)}` : ""}`,
    );
    if (proof) {
      lines.push(
        proof.ok
          ? `  proof: one real turn through the gateway completed in ${durationText(proof.ms)} (run ${proof.runId}${proof.status ? `, ${proof.status}` : ""})${proof.output ? ` — it answered: ${clip(proof.output, 160)}` : ""}`
          // `stage: "restart"` is the pid that never moved: the gateway that answered was never restarted, so
          // pointing the reader at the provider key would send them to look at the wrong thing.
          : proof.stage === "restart"
            ? `  proof FAILED: ${proof.reason || "the gateway process never changed"} — the gateway the board is talking to is the one it was talking to before, so nothing was restarted.`
            : `  proof FAILED: no real turn through the gateway — ${proof.reason || proof.stage || "unknown"}. Its port may answer while every run still dies; check the provider key in the gateway's .env.`,
      );
    }
    if (!list.length) lines.push(resumedList.length ? "  nothing was interrupted." : "  nothing was interrupted: no run was still going when it stopped.");
    else lines.push(`  ${list.length} run${list.length === 1 ? "" : "s"} interrupted; the completion payload of each follows.`);
    if (resumedList.length) {
      const what = resumedList.length === 1
        ? "1 run the restart cut this panel off from was still going in the gateway"
        : `${resumedList.length} runs the restart cut this panel off from were still going in the gateway`;
      lines.push(`  ${what}, so the panel re-attached and can steer again: ${resumedList.map((j) => `${j.id}${j.runId ? ` (run ${j.runId})` : ""}`).join(", ")} — nothing was interrupted there, and the outcome of each will be reported when it ends.`);
    }
    for (const j of list) {
      const payload = j.completion || null;
      lines.push(payload ? renderCompletionNotice(payload) : `completion — ${j.thread || j.id || "a run"} ended interrupted (no payload was measured)`);
    }
    lines.push("");
    lines.push(
      list.length
        ? "Say where each interrupted run had got to and whether anything of its work still needs picking up: an interrupted run never finished, and its tree may hold the commit it made before it stopped."
        : resumedList.length
          ? "A run the restart did not kill is still going: do not report it as stopped, and leave it to finish — its outcome will be reported when the run ends."
          : "Say whether anything on the board needs a look now that it is back.",
    );
    // The digest this wake carries is built when the turn starts, and it advertises every debt still owed. A
    // restart is exactly when those debts are looked at again, so the settle has to happen BEFORE the wake rather
    // than on the next sentry pass: on the 0.59.0 boot the pass settled three debts at 10:44:58 and the wake's own
    // turn still cut two trees at 10:45:08 from a digest that had already been read. `force` because a pass the
    // previous process ran 30 seconds before this boot must not throttle the one that matters.
    try {
      const skipped = await this.skipLandedReplays({ force: true });
      if (skipped.length) {
        lines.push(
          `  ${skipped.length} owed SPAWN line${skipped.length === 1 ? "" : "s"} settled before this wake — nothing was started for ${skipped.map((it) => it.turnId || "an unknown turn").join(", ")}.`,
        );
      }
    } catch (err) {
      this.onLog(`assistant: could not settle the spawn debt before the restart wake: ${String((err && err.message) || err)}`);
    }
    this.persist();
    this.emit();
    this.wake(lines.join("\n"), null, "restart", { force: true });
    return { target, ids, proof: proof || null, interrupted: list.length, reattached: resumedList.length, at: nowIso(), recordId };
  }
  tick() {
    this.lastTickAt = Date.now();
    try {
      const list = this.jobs.list();
      // One sentry, and it runs while ANY assistant is switched on: a board whose #1 is off but whose #2 is working
      // must still notice that #2's tree settled. Each rule below judges a run at the settings of the assistant that
      // owns it (see `evaluate`).
      if (this.assistants.some((a) => this.settingsFor(a.id).enabled)) {
        this.evaluate(list);
        this.checkWatches(list);
        // A turn of the assistant's own that nothing harvested (a restart mid-turn) is reconciled here, on the
        // sentry's own clock, from the lines the job store still holds.
        void this.checkCommandAudit(list).catch((err) =>
          this.onLog(`assistant: command audit failed: ${String((err && err.message) || err)}`),
        );
        // Before the spawn debt is escalated, settle the debts whose work already landed: a brief replayed onto a
        // tree main already holds is the boot that starts the same job twice. One git read per owed line, bounded
        // and throttled; it never starts anything. See `skipLandedReplays`.
        void this.skipLandedReplays().catch((err) =>
          this.onLog(`assistant: the landed-replay check failed: ${String((err && err.message) || err)}`),
        );
        // The third pass, and the only one about a claim the board cannot show: a SPAWN line that has become
        // neither a worker nor a card. See `checkSpawns`.
        this.checkSpawns(list);
        // The queue's quiet half: nothing of this assistant's has run for `queueIdleMinutes`, and its queue still
        // holds work. The settle trigger only fires when something ENDS; this is the failsafe for the row nothing
        // will ever settle. Its own catch, because a queue file that cannot be read must not stop the pass above.
        try {
          this.checkQueueIdle(this.nowMs(), list);
        } catch (err) {
          this.onLog(`assistant: the queue failsafe failed: ${String((err && err.message) || err)}`);
        }
        // The standing wake, for the assistants whose profile carries an interval (the Assistant Director's twenty
        // minutes). Same sentry, same clock: this is a read of the profile, not a second timer. Its own catch so a
        // cadence that cannot be read does not stop the rules above.
        try {
          this.checkCadence(this.nowMs());
        } catch (err) {
          this.onLog(`assistant: the cadence check failed: ${String((err && err.message) || err)}`);
        }
        // THE DAILY CLOCK (queue row 1112), for the assistants whose profile carries wake times: at each stored
        // local time, once a day, the sweep interval goes back to its floor and a look at the queue is delivered.
        // Same sentry, same clock: a read of the profile, not a second timer. Its own catch, so a clock that
        // cannot be read does not stop the passes above.
        try {
          this.checkWakeTimes(this.nowMs());
        } catch (err) {
          this.onLog(`assistant: the daily clock check failed: ${String((err && err.message) || err)}`);
        }
        // THE MACHINE WATCHDOG'S OWN RESULT (queue row 1574). The scheduled task that proves the event loop is
        // running records its verdict in Task Scheduler's Last Result, and nothing read it: the check could fail
        // every five minutes and the only witness was a log file nobody opens. This is the LAST check of the pass
        // on purpose - it is the only rule that starts a child process, so a slow `schtasks` cannot delay another
        // rule's evaluation. `pollWatchdogResult` answers at once and lands the wake when the read does; its own
        // catch, because a scheduler that cannot be asked must not stop the rules above.
        try {
          pollWatchdogResult(this, this.nowMs());
        } catch (err) {
          this.onLog(`assistant: the watchdog-result check failed: ${String((err && err.message) || err)}`);
        }
      }
      // Outside the `enabled` block on purpose: a spawn card on the board is a promise the panel made to the
      // reader, and "the assistant is switched off in Settings" is not a reason to let one sit unreported.
      this.checkSpawnWatches();
    } catch (err) {
      this.onLog(`assistant: tick failed: ${String((err && err.message) || err)}`);
    }
    // Eager completion is bookkeeping about what the board already holds, not a wake: a task whose thread settled
    // and whose PR reads MERGED is finished whether or not the sentry is switched on. It journals what it changed
    // and repaints the tab, and it never starts anything. See `sweepQueues`.
    //
    // Its own try, OUTSIDE the pass above, on purpose. Those are the reader's RULES; this is the board's bookkeeping.
    // A rule that throws used to take the sweep down with it — the one catch swallowed both, so every hold that had
    // stopped being true stayed parked until the next boot. A release is the one thing the tick can always afford:
    // a failed rule is logged, and the parked rows still go back.
    try {
      // THE WAVE HAND-OFF RIDES THE PANEL'S TICK (queue row 1795). A card can close with no settle naming it - its run
      // had ended and its pull request merged afterwards, so eager completion on a sweep is what closes it - and the
      // wave it belonged to then reads done while nothing crosses into the next one: the next READ opens that wave,
      // and before this call the open started nothing while the panel said the wave had opened. The pass is the wave
      // driver's own (lib/waves-driver.js `advanceOpened`), published on this Assistant when the composition root
      // builds the driver. It runs after the sweep for two reasons: a sweep is what closes a row, and a panel that
      // RESTARTED with the wave already open must still hand off, which no written row would announce. Its first
      // stage is one stat-cached read per queue file and answers nothing on a board with no closed wave behind an
      // open one; the fold behind it is paid only when a wave actually owes a start.
      const handoff = () => {
        if (typeof this.waveOpenedTick !== "function") return;
        try {
          this.waveOpenedTick();
        } catch (err) {
          this.onLog(`assistant: the wave hand-off failed: ${String((err && err.message) || err)}`);
        }
      };
      const result = this.sweepQueues();
      if (result && typeof result.then === "function") {
        result.then(
          () => handoff(),
          (err) => this.onLog(`assistant: the queue sweep failed: ${String((err && err.message) || err)}`),
        );
      } else {
        handoff();
      }
    } catch (err) {
      this.onLog(`assistant: the queue sweep failed: ${String((err && err.message) || err)}`);
    }
    this.writeNow();
  }

  // ---- rules --------------------------------------------------------------------------------

  // Escalation for a rule, and whether an alert is wanted at all.
  //
  // `notice` is the completion payload — what the run produced — which rides in the wake text but not in the
  // alert list, where evidence is one line per chip and the reader is not going to scroll a 16KB report.
  // `terminal` names the thread's terminal result when this alert IS one, so one finish cannot wake the
  // assistant twice (see `terminalClaim`).
  // `forceWake` exempts this alert's wake from the hourly budget. Only a settle asks for it: that notice is the
  // board's own news and no other rule carries it, so the budget must not be able to drop it.
  // `event` names the RUN event this card is about - `{ runId, kind }`, where `runId` is the job id and `kind` is
  // what happened to it. Two rules reporting one ending (the queue sweep the run's row owes, the watch the reader
  // asked for) are ONE card; see the fold below. A rule that does not hand one over is never folded, which is why a
  // failure card (`exited`, `interrupted`) is always filed.
  fired(rule, subject, { thread = null, turnId = null, title, detail, evidence = [], severity = "warn", draft = null, parked = false, choices = [], requestId = null, multiSelect = false, notice = "", terminal = null, forceWake = false, job = null, assistantId = null, event = null } = {}) {
    // Whose rules judge this alert and whose thread hears its wake. A caller that has the RUN hands it over, which is
    // the only way an alert about a worker in Assistant #2's tree can reach #2: `thread` alone is a worker thread and
    // belongs to no assistant at all. Without either hint the answer is #1, as every alert was before this.
    const owner = String(assistantId || "").trim() || (job ? this.assistantIdForJob(job) : null) || this.assistantIdForThread(thread) || PRIMARY_ASSISTANT;
    // The RULES are the run's assistant's: the level it set for this rule is about its own work. The RECEIVER is the
    // ladder's answer (`wakeTarget`): an alert stamped for a failed assistant routed its ASK press, and its wake, into
    // a thread that could not answer — the wake died at that thread's door. `wake()` asks the ladder again at the door,
    // so a roster that changed in between still gets the same guarantee.
    const route = this.wakeTarget(owner);
    const who = route.who;
    const settings = this.settingsFor(owner);
    const level = settings.rules[rule] || RULE_DEFS[rule]?.default || "alert";
    if (level === "log") {
      this.journalAdd(rule, thread, detail || title);
      return null;
    }
    const key = `${rule}|${subject}`;
    const now = this.nowMs();
    const recent = this.alerts.find((a) => a.key === key && (a.status === "open" || now - Date.parse(a.at) < settings.rearmSeconds * 1000));
    if (recent) return null;
    // ONE CARD PER RUN AND KIND (queue row 1088). One settle reaches this list by more than one rule: the queue
    // sweep the run's row owes (`fireQueueSweep`), the watch that was about to close on its thread (`checkWatches`),
    // and the default settle notice (`fireSettleGroup`). Each pushed its own card for the same ending, so the reader
    // read one settle twice. The identity is the RUN ID and the KIND of event, never the words: two real runs can
    // end identically (same status word, same subjects, same row title) and are still two endings, so text is never
    // the key. A rule that reports a DIFFERENT kind for the same run (a `failed` card beside a watch's `finish`)
    // keeps its own card, and a rule that hands over no event at all is never folded.
    //
    // The duplicate is not a dropped record: its words, its chips and its severity join the card that stands, and
    // the wake below still goes out with that card's id. What wakes an assistant is unchanged - this decides how many
    // CARDS one ending writes, not how many times a rule may speak.
    const runId = String(event?.runId || job?.id || turnId || "").trim();
    const kind = String(event?.kind || "").trim();
    const already =
      runId && kind
        ? this.alerts.find((a) => a.runId === runId && a.eventKind === kind && (a.status === "open" || now - Date.parse(a.at) < settings.rearmSeconds * 1000)) || null
        : null;
    const fresh = {
      id: randomUUID().slice(0, 8),
      key,
      rule,
      severity,
      thread,
      turnId,
      title,
      detail,
      evidence,
      at: this.atIso(),
      status: "open",
      level,
      // WHICH assistant this alert is for, stamped at FIRE time for every alert — Assistant #1's included. It used to
      // be written only for an extra assistant, which left #1's alerts indistinguishable from the legacy records that
      // predate the split; the Alerts tab, its count and the spawn strip are filtered on this field, so #1 has to be
      // as nameable as #2.
      //
      // The OWNER, not the receiver: `who` is where the ladder routed the wake, and an alert about #2's failed turn
      // that #1 had to take is still #2's alert — the same answer a legacy record gets from its thread. The wake above
      // is routed by `wake()` again at its door, so this stamp never decides which thread hears it.
      assistantId: owner,
      draft,
      // A question the run is parked on: answering it needs the clarify endpoint, not a reply.
      parked: Boolean(parked),
      choices: Array.isArray(choices) ? choices : [],
      requestId: requestId || null,
      multiSelect: Boolean(multiSelect),
      // WHAT THIS CARD IS ABOUT, in the two words that decide identity: the run and the kind of event. Written on
      // the card so the fold above can find it, and so a reader (or a test) can say which run an alert is about.
      runId: runId || null,
      eventKind: kind || null,
    };
    let alert = fresh;
    if (already) {
      const also = Array.isArray(already.alsoRules) ? already.alsoRules : [];
      if (!also.includes(rule)) already.alsoRules = [...also, rule];
      // Severity only ever climbs: a `warn` ending folded onto an `info` card must not read as information.
      if (severity === "bad" || (severity === "warn" && already.severity === "info")) already.severity = severity;
      const chips = Array.isArray(already.evidence) ? already.evidence : (already.evidence = []);
      const have = new Set(chips.map((chip) => String(chip?.label || "")));
      for (const chip of Array.isArray(evidence) ? evidence : []) {
        if (!chip || have.has(String(chip.label || ""))) continue;
        have.add(String(chip.label || ""));
        chips.push(chip);
      }
      // The second rule's own title rides on the one card, because its words are the half of the ending the first
      // rule could not say (the watch the reader asked for, the sweep that names the row). It is the TITLE and not
      // the detail: the two rules' detail sentences often share their first clause ("<run> ended normal"), so a
      // detail-vs-detail comparison drops the half that is worth reading. `at` is left alone: a card does not jump
      // down the reader's list because a second rule noticed the same finish.
      const fold = `${rule}: ${clip(title, 140)}`;
      if (!String(already.detail || "").includes(fold)) {
        const joined = `${already.detail || already.title} · ${fold}`;
        already.detail = joined.length > 600 ? `${joined.slice(0, 600)}…` : joined;
      }
      alert = already;
      this.journalAdd(rule, thread, `${clip(title, 120)} - already the card ${already.id} for run ${runId} (${kind}), so this ending is one card`);
    } else {
      this.alerts.push(alert);
      if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
      this.journalAdd(rule, thread, detail || title);
    }
    this.persist();
    if (level === "wake" || level === "act") {
      // One terminal wake per thread's finish: a worker's terminal result is a single event on this board, and
      // two rules can see the same one — a watch closing and a turn cut off mid-flight are the same finish. The
      // claim is taken HERE, where the wake is decided, so a rule the reader left at `alert` never spends it,
      // and the second rule's alert still lands in the list with its payload.
      if (!terminal || this.terminalClaim(terminal.thread, terminal.key)) {
        const sent = this.wake(`[${rule}] ${title}${detail ? ` — ${detail}` : ""}${notice ? `\n${notice}` : ""}`, alert.id, rule, { force: forceWake, assistantId: who });
        // A REFUSED wake is not a delivery, so it must not keep the claim. `wake()` refuses at its own door (the
        // hourly budget for a sweep, an assistant switched off) and never queues anything; leaving the claim taken
        // made the next pass read this finish as already handed over and journal `wake-once` instead of waking —
        // the completion lost with no turn ever started (#69). Give back only the claim this finish made: a newer
        // turn's key on the same thread is not this caller's to erase.
        if (terminal && sent && sent.queued === false && (sent.refused === "budget" || sent.refused === "disabled")) {
          this.releaseTerminalClaim(terminal.thread, terminal.key);
        }
      } else {
        this.journalAdd("wake-once", thread, `${clip(title, 120)} — that finish had already been handed over, so this alert is not another wake`);
      }
    }
    this.emit();
    return alert;
  }

  // One terminal wake per thread's finish, remembered across restarts. The key names the TURN and the moment it
  // ended, so a later turn of the same thread (a reply, a revive) is a new terminal event and does wake again,
  // while the same turn seen by a second rule — or re-seen after a restart — never does.
  terminalClaim(thread, key) {
    const t = String(thread || "");
    if (!t || !key) return true; // nothing to claim against: an alert with no turn is not a terminal notice
    if (this.terminalWakes.get(t) === key) return false;
    this.terminalWakes.set(t, String(key));
    if (this.terminalWakes.size > 200) this.terminalWakes = new Map([...this.terminalWakes].slice(-100));
    this.persist();
    return true;
  }

  // The other half of `terminalClaim`: a wake that was refused never handed the finish over, so the claim it took
  // has to go back or the next attempt reads the finish as delivered. Keyed exactly, so a later turn's claim on the
  // same thread survives a refusal that belongs to an earlier one.
  releaseTerminalClaim(thread, key) {
    const t = String(thread || "");
    const k = String(key || "");
    if (!t || !k || this.terminalWakes.get(t) !== k) return false;
    this.terminalWakes.delete(t);
    this.persist();
    return true;
  }

  // `now` is a parameter so a sweep can be driven at a chosen instant — the quiet rule's key is built from the run's
  // own silence, and proving that one unchanged run raises one alert needs two sweeps either side of a minute
  // boundary without waiting out the minute.
  evaluate(list, now = Date.now()) {
    const workers = list.filter((j) => !this.isAssistantThread(j.thread));
    const live = workers.filter(isLive);
    // A watchdog LONG RUN alert is a CONDITION ("this run is still going"), not a fact about the past: the pass
    // that sees the run ended, gone from the board, or no longer running closes its one record. Both pages' copies
    // point at that record, so both go with it - and a run that is still going keeps its open alert and its id.
    {
      const byId = new Map(list.map((j) => [String(j?.id == null ? "" : j.id), j]));
      for (const a of this.alerts) {
        if (a.status !== "open" || !a.watchdog || a.watchdog.kind !== "longrun") continue;
        const job = byId.get(String(a.watchdog.jobId == null ? "" : a.watchdog.jobId));
        const running = Boolean(job) && String(job.status || "").toLowerCase() === "running" && !job.endedAt;
        if (running) continue;
        a.status = "done";
        a.closedAt = nowIso();
        this.journalAdd("watchdog-settled", a.thread || null, `${clip(a.title, 120)} - the run is no longer running, so the alert is closed`);
        this.persist();
      }
    }

    for (const j of live) {
      const lines = (j.lines || []).slice(-MAX_LINES);
      const label = nameOf(j);
      const age = now - Date.parse(j.startedAt || nowIso());

      // A loop is a LIVE condition, and it wakes its owner once per run and per tool (row #904). The subject
      // is the run and the tool, never the repeat count, so a loop that grows from 4 to 40 repeats is one
      // alert inside `fired`'s rearm window; a second tool looping in the same run is a different subject and
      // does wake again. `loopWakesOf` answers nothing for a run that already settled, and its words carry the
      // tool, the count, the repeating argument and whether anything was written or committed since the loop
      // began. It also reads the run's TREE stamp: a repeat with a write between its calls is progress, not a
      // loop, and a run whose tree has not been read yet is deferred to the next pass rather than judged on
      // the console alone (queue row 1184). `now` is the pass clock the stamp's freshness is judged by. The
      // level is the owner's `loop` rule, which ships at wake.
      for (const loop of loopWakesOf(j, lines, this.settings.repeatLimit, { now })) {
        this.fired("loop", loop.key, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: loop.title,
          detail: `${label}: ${loop.detail}`,
          evidence: loop.evidence,
          severity: "warn",
        });
      }

      const err = detectErrorRepeat(lines, this.settings.repeatLimit);
      if (err) {
        this.fired("errorloop", `${j.thread}|${j.id}|${err.key}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: `the same failure ${err.count}×`,
          detail: `${label}: ${err.key}`,
          evidence: [
            { label: "repeats", value: String(err.count) },
            { label: "failure", value: clip(err.key, 140) },
          ],
          severity: "bad",
        });
      }

      // STRANDED, before QUIET, and never both. `quiet` is the fact that a run has printed nothing (a long build
      // looks exactly like it); `stranded` is the verdict that nothing on either side can move it - the card waits on
      // a person while the gateway holds no matching control (lib/jobs.js `sweepStrandedRuns`). The mark is the job
      // store's, already made and already proved; the alert is this rule's, fired ONCE per silence because the
      // subject carries the instant the silence started, and it NAMES THE TREE: an alert that says only "no output"
      // leaves the reader to go and find which of thirty rows it is about.
      if (j.stranded) {
        const tree = String(j.stranded.treeName || "").trim();
        const since = Number(j.stranded.since) || 0;
        this.fired("stranded", `${j.thread}|${j.id}|${j.runId || ""}|${since}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: `stranded${tree ? ` in ${tree}` : ""}: nothing can release it`,
          detail: `${label}${tree ? ` in ${tree}` : ""}: ${j.stranded.why || j.stranded.reason || "the gateway holds nothing this card is waiting for"}. Silent for ${minutes(Number(j.stranded.quietSeconds) * 1000 || 0)}; the way out is a stop (POST /api/jobs/stop).`,
          evidence: [
            { label: "tree", value: tree || "(none recorded)" },
            { label: "waiting on", value: String(j.stranded.parked || "nothing") },
            { label: "run says", value: String(j.stranded.runStatus || "unknown") },
            { label: "silent for", value: minutes(Number(j.stranded.quietSeconds) * 1000 || 0) },
          ],
          severity: "bad",
        });
      }

      // `age` moves with every sweep, so it can never be part of the subject: a last line with no
      // timestamp (the revive path pushes one) used to fall back to it, the key changed on every
      // pass, and the rearm dedupe in `fired()` could never match - one stuck run re-fired this
      // rule every sweep and, at `wake`, started a turn each time. A silence is identified by where
      // it started: the last line's own timestamp when it has one, the run's start when it does not.
      const lineAt = Number(lines.length ? lines[lines.length - 1].at : 0);
      const quietSince = Number.isFinite(lineAt) && lineAt > 0 ? lineAt : Date.parse(j.startedAt || "") || 0;
      const quietFor = quietSince ? now - quietSince : age;
      if (j.status === "running" && !j.question && !j.stranded && quietFor >= this.settings.quietSeconds * 1000) {
        // The subject is the SILENCE, not the clock. Keyed on `Math.floor(quietFor / 60000)` it changed every
        // minute, so one unchanged run raised a fresh alert on the next sweep after each boundary and a `wake`
        // rule turned that into a second turn's worth of noise for the same fact (measured: 33m and 34m for one
        // run, same last line both times). Thread + turn + run id + the point the silence started - the run's own
        // last-output timestamp, or its start when that line carries none - is one silence however many sweeps see
        // it, and a genuinely new quiet period starts somewhere else.
        this.fired("quiet", `${j.thread}|${j.id}|${j.runId || ""}|${quietSince}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: `no new output for ${minutes(quietFor)}`,
          detail: `${label} is still marked running but has printed nothing new. A long build looks exactly like this.`,
          evidence: [
            { label: "last line", value: lines.length ? clip(lines[lines.length - 1].text, 120) : "(none yet)" },
            { label: "silent for", value: minutes(quietFor) },
          ],
          severity: "info",
        });
      }

      if (j.approval) {
        const at = Date.parse(j.approval.at || j.approval.requestedAt || j.startedAt || nowIso());
        const waited = now - at;
        if (waited >= this.settings.approvalSeconds * 1000) {
          this.fired("approval", `${j.thread}|${j.id}|${clip(j.approval.command || "", 80)}`, {
            thread: j.thread,
            turnId: j.id,
            job: j,
            title: `parked on approval for ${minutes(waited)}`,
            detail: `${label} is waiting on: ${clip(j.approval.command || j.approval.description || "(no command shown)", 160)}`,
            evidence: [
              { label: "waiting", value: minutes(waited) },
              { label: "command", value: clip(j.approval.command || "", 160) },
            ],
            severity: "bad",
          });
        }
      }

      // A turn parked on the clarify tool is blocked on a person exactly like an approval, and unlike a
      // question in prose this one holds the run open until somebody answers it. A standing rule that
      // names one of the offered choices answers it outright; anything else is put in front of the
      // reader with the box one click away. Keyed per request, so a long wait is one alert, not a tick each.
      if (j.question) {
        const waited = now - Date.parse(j.question.at || j.startedAt || nowIso());
        const pick = pickChoice(j.question, this.rules);
        const hit = pick ? pick.rule : matchRule(j.question.question, this.rules)?.rule || null;
        const choices = Array.isArray(j.question.choices) ? j.question.choices : [];
        const draft = {
          thread: j.thread,
          text: pick ? pick.choice : hit ? hit.text : "",
          confidence: pick ? "rule+choice" : hit ? "rule" : "none",
          source: pick ? `standing rule → “${clip(pick.choice, 60)}”` : hit ? "standing rule" : "needs you",
        };
        const subject = `${j.thread}|${j.id}|parked|${j.question.requestId || ""}`;
        const alert = this.fired("question", subject, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          parked: true,
          choices,
          requestId: j.question.requestId || null,
          multiSelect: Boolean(j.question.multiSelect),
          title: `waiting on your answer: ${clip(j.question.question, 70)}`,
          detail: `${label} is parked on a question · waiting ${minutes(waited)} · ${choices.length ? `${choices.length} choices` : "free text"}`,
          evidence: [
            ...(choices.length
              ? [{ label: "choices", value: clip(choices.map((c) => String(c).replace(/\s*\(Recommended\)\s*$/i, "")).join(" · "), 200) }]
              : []),
            { label: "waiting", value: minutes(waited) },
          ],
          severity: "warn",
          draft,
        });
        // One alert per request id. A rule written while it is open still takes effect: the alert found
        // again here is the same question, so its draft is refreshed instead of a second alert appearing.
        const open = alert || this.alerts.find((a) => a.key === `question|${subject}` && a.status === "open") || null;

        // ---- asked again, on the clock -------------------------------------------------------
        // A parked question is either answered or it is not; nothing about the run will change on its own,
        // so the panel keeps asking. Anchored to the LAST ask — the question's own `at` for the first
        // repeat, then the last re-ask — and never to a turn or to a sweep, so a five-second sentry
        // produces one reminder an hour rather than three hundred. `reaskQuestion` moves the count on the
        // wait the card and the room message already hold; this alert is that same entry, edited in place.
        const parkedAt = Date.parse(j.question.at || j.startedAt || "") || now;
        const lastAsk = Date.parse(open?.lastAskedAt || "") || parkedAt;
        // An answer on its way to the gateway is not an unanswered question: the marker is written by
        // Jobs.answerQuestion before its first await, and re-publishing here would tell the reader to
        // answer what they just answered (and move the count on a question that is about to close).
        const answering = this.jobs.questionAnswerInFlight?.(j.id, j.question.requestId) || false;
        // A card the reader handed to an owner is not asked again of the reader: the reader asked someone else to
        // decide, and a reminder would be the panel pulling the card in two directions at once. The cap in
        // lib/clarify-owner.js is what moves it next, and it moves it back to the reader.
        const withOwner = j.question.ownerAsk?.state === "asked";
        if (open && !answering && !withOwner && now - parkedAt >= CLARIFY_REASK_AFTER_MS && now - lastAsk >= CLARIFY_REASK_EVERY_MS) {
          const askedAgain = this.jobs.reaskQuestion?.(j.id, j.question.requestId) || null;
          if (askedAgain) {
            // `asks` counts the question itself: 1 is the first ask, 2 the first re-ask. The title is left
            // alone so the alert's identity does not move; what moves is the count, the detail line, and
            // `at` — the entry is RAISED again, so it goes back to the top of the newest-first list the
            // reader scans. That is the re-ask: the same entry, back in front of them, saying how often.
            open.asks = (Number(open.asks) || 1) + 1;
            open.at = this.atIso();
            open.lastAskedAt = open.at;
            open.detail = `${label} is parked on a question · waiting ${minutes(waited)} · asked again (${open.asks}×, still nothing)`;
            this.journalAdd(
              "question-reask",
              j.thread,
              `“${clip(j.question.question, 120)}” — asked again (${open.asks}× over ${minutes(waited)})`,
            );
            this.persist();
            this.emit();
            // A wake is the READER's setting, not this clock's: `question` ships at `alert`, and a rule set
            // to `wake`/`act` gets one reminder an hour. `question` is not in SWEEP_WAKE_RULES, so when it
            // does wake, the hourly budget cannot refuse it. The level is read from the run's OWNER, the
            // same assistant `fired()` read it from above.
            const owner = this.assistantIdForJob(j);
            const level = this.settingsFor(owner).rules.question || RULE_DEFS.question?.default || "alert";
            if (level === "wake" || level === "act") {
              this.wake(
                `[question] still waiting on your answer: ${clip(j.question.question, 90)} — ${label} has been parked ${minutes(waited)}, asked again (${open.asks}×)`,
                open.id,
                "question",
                { assistantId: owner },
              );
            }
          }
        }

        if (open && (open.draft?.text !== draft.text || open.draft?.confidence !== draft.confidence)) {
          open.draft = draft;
          open.choices = choices;
          open.multiSelect = Boolean(j.question.multiSelect);
          this.persist();
          this.emit();
        }
        // Auto autonomy only sends what a standing rule named outright. A draft stays a draft: the
        // whole point of the confidence flag is that nothing guesses at a person's intent. `autoTried`
        // makes one attempt per alert, so a refusal cannot become a tick-by-tick retry.
        //
        // NEVER BEHIND THE OWNER. A card the reader handed to an assistant is that assistant's to decide; a standing
        // rule answering it here would be the panel taking the decision back without saying so. The gate is the card's
        // own state, so the owner's own answer (through the ANSWER line) is the only non-reader answer while it holds.
        if (open && pick && this.settings.autonomy === "auto" && !open.autoTried && j.question?.ownerAsk?.state !== "asked") {
          open.autoTried = true;
          this.jobs
            .answerQuestion(j.id, pick.choice)
            .then((r) => {
              if (!r.ok) return this.journalAdd("answer-failed", j.thread, r.error || "the gateway refused the answer");
              open.status = "answered";
              open.closedAt = nowIso();
              open.answer = clip(pick.choice, 200);
              this.journalAdd("answered-question", j.thread, `“${clip(pick.choice, 120)}” from a standing rule`);
              this.persist();
              this.emit();
            })
            .catch((err) => this.journalAdd("answer-failed", j.thread, String((err && err.message) || err)));
        }
      }

      const pct = Number(j.stats?.context_percent);
      if (Number.isFinite(pct) && pct >= this.settings.contextPercent) {
        this.fired("context", `${j.thread}|${j.id}|${Math.round(pct)}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: `context at ${Math.round(pct)}%`,
          detail: `${label} is close to its context ceiling — the next turn will compress or truncate.`,
          evidence: [{ label: "context", value: `${Math.round(pct)}%` }],
          severity: "info",
        });
      }
    }

    // A parked-question alert lives only as long as the question does. Answered on the card, on another
    // surface, withdrawn by a stop or timed out, it closes here with nothing to click — the same rule the
    // card's own box follows, so the float never offers an answer to a prompt that is already gone.
    {
      const byId = new Map(workers.map((j) => [j.id, j]));
      for (const a of this.alerts) {
        if (a.status !== "open" || !a.parked) continue;
        const job = byId.get(a.turnId);
        const still = Boolean(job?.question) && (!a.requestId || job.question.requestId === a.requestId);
        if (still) continue;
        a.status = "answered";
        a.closedAt = nowIso();
        this.journalAdd("question-closed", a.thread, `“${clip(a.title, 120)}” was answered or withdrawn`);
        this.persist();
      }
    }

    // Two live turns in one tree. Keyed on the pair, so the alert is one per collision, not one per tick.
    const byTree = new Map();
    for (const j of live) {
      const tree = normPath(jobTreePath(j) || "");
      if (!tree) continue;
      byTree.set(tree, [...(byTree.get(tree) || []), j]);
    }
    for (const [tree, group] of byTree) {
      if (group.length < 2) continue;
      // Two turns of one thread are that agent's own queue, not two agents in one tree.
      if (new Set(group.map((j) => j.thread)).size < 2) continue;
      const threads = group.map((j) => j.thread).sort();
      this.fired("collision", threads.join("+"), {
        thread: group[0].thread,
        job: group[0],
        title: `${group.length} agents live in one tree`,
        detail: `${group.map(nameOf).join(" · ")} are all working in ${tree}`,
        evidence: group.map((j) => ({ label: nameOf(j), value: j.thread })),
        severity: "warn",
      });
    }

    // Turns that ended a moment ago: the question and the bare-work checks are about a finish, and a
    // finish older than the window was already seen (or belongs to a previous run of the panel).
    for (const j of workers) {
      if (isLive(j)) continue;
      const ended = Date.parse(j.endedAt || 0);
      if (!ended || now - ended > 15 * 60_000) continue;
      const answer = lastProse(j.lines);
      const q = looksLikeQuestion(answer);
      if (q) {
        const hit = matchRule(q.text, this.rules);
        this.fired("question", `${j.thread}|${j.id}|${q.text.slice(0, 60)}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: hit ? "asked something a standing rule covers" : "asked you a question",
          detail: `${nameOf(j)}: “${clip(q.text, 220)}”`,
          evidence: [
            { label: "answer", value: clip(answer, 220) },
            hit ? { label: "standing rule", value: clip(hit.rule.text, 160) } : { label: "no rule", value: "nothing written down covers this" },
          ],
          severity: hit ? "info" : "warn",
          draft: hit
            ? { thread: j.thread, text: hit.rule.text, confidence: "rule", source: "standing rule" }
            : { thread: j.thread, text: "", confidence: "none", source: "needs you" },
        });
      }
      const bare = looksLikeBareWork(j.prompt, j.lines, j.artifacts);
      if (bare && j.status === "done") {
        this.fired("noevidence", `${j.thread}|${j.id}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: "finished with no evidence",
          detail: `${nameOf(j)} ended as done without writing a file or running anything — the answer is the only artifact.`,
          evidence: [
            { label: "tools used", value: bare.tools.length ? bare.tools.join(", ") : "none" },
            { label: "deliverables", value: "0 files" },
          ],
          severity: "info",
        });
      }
    }

    // A worker that finished and left its work sitting in the tree. The board already carries MERGE STATE per row;
    // this is the assistant noticing for a reader who is not looking at that row — which is how a finished agent's
    // uncommitted docs sat there until something else mentioned them.
    const rows = this.getRows();
    if (rows.length) {
      const byPath = new Map();
      for (const r of rows) byPath.set(normPath(r.path), r);
      for (const j of workers) {
        if (isLive(j)) continue;
        // Same rule as a watch: a job the panel stopped tracking still ended, on its last line.
        const ended = endedAtMs(j);
        if (!ended || now - ended > this.settings.leftoverMinutes * 60_000) continue;
        // The tree has to exist to hold anything. A deleted worktree leaves an empty directory behind, and git
        // run inside it answers for the *parent* repository (branch main, the reader's dirty files), which is
        // how a worker whose tree was gone was reported as leaving the reader's two untracked files behind.
        const treePath = jobTreePath(j) || "";
        if (!treePath || !existsSync(treePath)) continue;
        // …and a path that is not a WORKTREE any more holds none of this worker's work. The panel evicts a tree and
        // leaves the empty directory behind; `git -C` inside it does not fail, it walks UP to the primary checkout
        // and answers with the reader's own branch and files — that is how "2 modified · 4 untracked — branch main"
        // was reported as a leftover for a tree that had been gone for hours. A row left in the store from before
        // the scan learned to refuse those paths must not resurrect it either, so the folder itself is asked
        // (lib/own-tree.js `treeOnDisk`) and the scan's own refusal is read as well. A husk is "tree gone (evicted,
        // directory left behind)", never a leftover.
        if (!treeOnDisk(treePath).there) continue;
        // …and a tree a LIVE run now occupies is not this worker's leftover any more. The sweep re-checks the
        // tree at sweep time, so a SPAWN IN into a just-finished tree read that new agent's own edits as the old
        // worker's abandoned work — observed four times on one tree, the counts rising 1 modified → 2 modified →
        // 2 modified + 1 untracked → 2 modified + 2 untracked as the second agent worked. `runningJobs()` is the
        // predicate: a tree a live run's cwd holds raises no leftover, which is the check standing rule 16 asks a
        // reader to make before re-issuing work into a tree. A tree no live run holds alerts exactly as before.
        if (this.jobs?.runInTree?.(treePath)) continue;
        const row = byPath.get(normPath(treePath));
        if (!row) continue;
        // The scan already answered the same question the line above asks (lib/scan.js sets `released` when the path
        // is not a tree of its own). Its row carries no counts, but a row written before that guard existed can
        // still be in the store, so both answers are required before a leftover is claimed.
        if (row.released) continue;
        // A thread running in the base checkout is not a worker with a tree of its own: its "uncommitted work"
        // is the reader's own working copy, and the files in it may predate the turn by weeks. That produced
        // "finished with uncommitted work — 2 untracked — branch main" for files the agent never touched, which
        // reads as an accusation. Leftover work is a worktree fact, so only worktree jobs are judged by it.
        if (j.baseCheckout) continue;
        if (!j.worktreePath && j.projectPath && normPath(row.path) === normPath(j.projectPath)) continue;
        const dirty = (row.dirtyFiles || []).length;
        const untracked = (row.untrackedFiles || []).length;
        const ahead = Number(row.ahead) || 0;
        // Uncommitted work is the signal. A branch carrying commits that are not on main is the normal state of an
        // agent's tree until the reader merges it — that is what the board's MERGE STATE is for, and alerting on it
        // would fire for every worker that ever committed anything.
        if (!dirty && !untracked) continue;
        const bits = [dirty ? `${dirty} modified` : null, untracked ? `${untracked} untracked` : null].filter(Boolean);
        this.fired("leftover", `${j.thread}|${dirty}|${untracked}`, {
          thread: j.thread,
          turnId: j.id,
          job: j,
          title: `${nameOf(j)} finished with uncommitted work`,
          detail:
            `${bits.join(" · ")} — ${row.branch ? `branch ${row.branch}` : clip(row.path, 100)}` +
            `${ahead ? ` · ${ahead} commit${ahead === 1 ? "" : "s"} not on main` : ""}${/MERGED|ON (MAIN|BASE)/i.test(String(row.verdict || "")) ? "" : ` · ${row.verdict || "not merged"}`}`,
          evidence: [
            { label: "tree", value: clip(row.path, 120) },
            { label: "left", value: bits.join(" · ") },
            { label: "verdict", value: String(row.verdict || "unknown") },
          ],
          severity: "warn",
        });
      }
    }

    // The same failure coming back turn after turn. `loop` sees one turn; this is the thread — the reader replied, the
    // agent tried again, and landed in the same place. Consecutive is the point: a turn that comes back clean breaks
    // the streak, because that is a reply that did change the outcome.
    const byThread = new Map();
    for (const j of workers) {
      const list = byThread.get(j.thread) || [];
      list.push(j);
      byThread.set(j.thread, list);
    }
    for (const [thread, turns] of byThread) {
      if (turns.length < this.settings.repeatTurns) continue;
      const ordered = turns
        .slice()
        .sort((a, b) => (Number(a.turn) || 0) - (Number(b.turn) || 0))
        .slice(-8);
      let sig = null;
      let streak = 0;
      let firstTurn = null;
      for (const t of ordered) {
        // A running turn has not finished failing yet, and a card that owes the gateway an answer is not one
        // either: its last line is not a verdict (queue row 1222).
        if (isLive(t) || owesLivenessAnswer(t)) continue;
        const f = turnFailure(t);
        if (!f) {
          sig = null;
          streak = 0;
          firstTurn = null;
          continue;
        }
        if (f === sig) streak += 1;
        else {
          sig = f;
          streak = 1;
          firstTurn = t;
        }
      }
      if (!sig || streak < this.settings.repeatTurns) continue;
      const last = ordered[ordered.length - 1];
      const what = sig.replace(/^(fail|call):/, "").replace(/\|$/, "");
      this.fired("repeat", `${thread}|${sig}`, {
        thread,
        turnId: last?.id || null,
        job: last || null,
        title: `the same failure in ${streak} turns in a row`,
        detail: `${nameOf(last)} keeps ending on: ${clip(what, 200)}`,
        evidence: [
          { label: "turns", value: String(streak) },
          { label: "since", value: firstTurn?.turn ? `turn ${firstTurn.turn}` : "" },
          { label: "failure", value: clip(what, 160) },
        ],
        severity: "warn",
      });
    }

    // A run that has settled failed — the card's EXITED chip. The status is the run's own (the store's), never the
    // page's DOM, and `checkExit` takes each terminal key once; the threshold and the repair check live there. The
    // sweep is what makes the rule work even when the float is closed, and what picks the run up after a reload.
    for (const j of workers) {
      if (j.status !== "failed") continue;
      this.checkExit(j, now, workers);
    }

    // A turn cut off mid-flight. `jobs.load()` rewrites every running job as `interrupted` when the panel restarts,
    // so this is usually a restart rather than a worker that failed — and one restart stamps all of them at once.
    // Only a thread's LATEST turn is news: an interrupted turn a later turn has since taken over was dealt with by
    // that turn (a resume), and reporting it would hand the reader a restart's whole history as new findings.
    // "Latest" is the newest start time — see `newerTurn` for why `turn` cannot be trusted for that.
    const latestTurn = new Map();
    for (const j of workers) {
      const prev = latestTurn.get(j.thread);
      if (!prev || newerTurn(j, prev)) latestTurn.set(j.thread, j);
    }
    for (const [thread, j] of latestTurn) {
      if (j.status !== "interrupted") continue;
      // Same rule as a finish: the payload is only worth filing once the tree facts have landed.
      if (j.tree?.pending && now - Number(j.tree.at || now) < 30_000) continue;
      const stopped = endedAtMs(j);
      // The same payload a finish carries: a turn that stopped mid-flight is exactly the case where the
      // assistant has to know what the run had produced and whether that work is on the branch already.
      const payload = j.completion || null;
      const word = payload?.word || "interrupted";
      this.fired("interrupted", thread, {
        thread,
        turnId: j.id,
        job: j,
        title: `${nameOf(j)} did not finish`,
        detail:
          `${nameOf(j)} ended ${word} rather than finished${payload?.reason ? ` — ${payload.reason}` : " — usually a panel restart"}.` +
          " Check whether that turn's work is already committed or merged before reviving it.",
        evidence: [
          { label: "turn", value: j.id },
          { label: "endedAt", value: j.endedAt || "none — the panel restarted mid-run" },
          { label: "last activity", value: stopped ? `${minutes(now - stopped)} ago` : "unknown" },
          ...completionEvidence(payload),
        ],
        severity: "warn",
        notice: payload ? renderCompletionNotice(payload) : "",
        // The finish this alert is about, claimed once: if a watch on the same thread already woke the
        // assistant about this terminal result, this is an alert and a journal line, not a second wake.
        terminal: { thread, key: terminalKey(j) },
      });
    }

    // Delegated children. The gateway never puts a child's work on the parent's stream, so a child that has gone
    // quiet is invisible on the card. "No activity for 6m" is the honest wording: a long tool call looks identical.
    let roster = {};
    try {
      roster = this.getChildren() || {};
    } catch {
      roster = {};
    }
    const parentName = new Map(workers.map((j) => [j.thread, nameOf(j)]));
    for (const [parent, kids] of Object.entries(roster)) {
      // Only children of a thread this board is showing: the gateway store holds a day of sessions, including the
      // CLI's own, and the assistant watches this board.
      if (!parentName.has(parent)) continue;
      for (const k of Array.isArray(kids) ? kids : []) {
        if (!k || !k.running) continue;
        const silent = now - (Number(k.lastSeen) || now);
        if (silent < this.settings.childQuietSeconds * 1000) continue;
        this.fired("child", `${parent}|${k.id}`, {
          thread: parent,
          turnId: null,
          title: `subagent has produced nothing for ${minutes(silent)}`,
          detail: `${clip(k.title, 90)} (delegated by ${parentName.get(parent) || parent})${k.preview ? ` — last: ${clip(k.preview, 120)}` : ""}`,
          evidence: [
            { label: "child", value: clip(k.title, 100) },
            { label: "silent", value: minutes(silent) },
            { label: "messages", value: String(k.msgs || 0) },
          ],
          severity: "warn",
        });
      }
    }
  }

  checkWatches(list) {
    if (!this.watches.length) return;
    const now = Date.now();
    for (const w of this.watches) {
      if (w.state === "done") continue;
      const turns = list.filter((j) => j.thread === w.thread).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
      const latest = turns[0];
      const since = Date.parse(w.at || 0);
      const live = turns.some(isLive);
      // WHOSE notice this is, read ONCE per watch and above BOTH branches below. A watch stamped with an owner is
      // that assistant's, and its notice goes there — the reader asked THAT assistant to keep an eye on the thread. An
      // unstamped (legacy) record keeps the routing it always had, which `fired` derives from the run's tree and then
      // its thread: a legacy watch on a worker in Assistant #2's tree still reaches #2. Read here rather than inside the
      // finished branch because the OVERDUE branch fires a notice too, and a `const` declared in the first branch is not
      // in scope in the second: every overdue watch threw `noticeFor is not defined` and filed nothing.
      const noticeFor = String(w.assistantId || "").trim() ? this.watchOwnerOf(w) : null;
      // A turn is over when it ended — and also when the panel stopped watching it. A restart mid-run leaves the
      // job `interrupted` with no `endedAt`, and a watch on it used to sit at "watching" forever.
      const endedMs = endedAtMs(latest);
      // A STATUS READ THAT COULD NOT BE MADE IS NOT AN ENDING (queue row 1222). An `unknown` card owes the gateway
      // an answer: the run may be alive, and nothing here knows. The watch stays open across those reads - the
      // orphan sweep and the card's own press are the retry - instead of settling on one, and `endedAtMs` is the
      // other half of the same rule (it answers 0 for this card). Measured: six watches closed as "ended failed"
      // for six runs that were alive and advancing, and one closed two seconds before its run was re-attached as
      // running at the 06:20 bounce. A real ending is never held open by this: every path that settles a card
      // clears the pending marker and writes `endedAt` (adoptRun, markInterruptedByRestart, settle), and a
      // re-attached card clears the marker with its clock, so a done, failed, cancelled or interrupted card
      // answers "not owed" and reaches the branch below at once.
      if (owesLivenessAnswer(latest)) continue;
      const finished = Boolean(latest) && endedMs > since && !live;
      if (finished) {
        // A finish whose tree facts are still being measured is filed on the NEXT pass, not this one: a notice
        // that says "commits not measured" is worse than one that arrives three seconds later saying what is
        // actually in the tree. `tree.pending` is cleared by the measurement, and a measurement stuck past 30s
        // (a git call that will not answer) files it anyway rather than leaving the watch open forever. The
        // watch is left OPEN here, so nothing is lost — the next pass is the one that files it.
        if (latest.tree?.pending && now - Number(latest.tree.at || now) < 30_000) continue;
        w.state = "done";
        w.doneAt = nowIso();
        // What it produced, not just that it stopped. A watch is the reader asking to be told, and the notice
        // now carries the payload the run left behind: how it ended and on whose authority, how long it took,
        // where it worked, whether it left anything to merge, its last words, and the report it wrote if it
        // wrote one. `latest.completion` is built by the job store from the run's terminal result; a turn from
        // a store written before that existed still gets its status word mapped into the three the notice uses.
        const payload = latest.completion || null;
        const word = payload?.word || wordForStatus(latest.status);
        this.fired("watch", `${w.id}|finished`, {
          thread: w.thread,
          turnId: latest.id,
          job: latest,
          ...(noticeFor ? { assistantId: noticeFor } : {}),
          title: `watch finished: ${clip(w.title, 90)}`,
          detail: `${nameOf(latest)} ended ${word}${payload?.reason ? ` — ${payload.reason}` : ""}${w.doneWhen ? ` — was watching for: ${clip(w.doneWhen, 120)}` : ""}`,
          evidence: [
            { label: "watching", value: clip(w.title, 140) },
            { label: "last line", value: clip(lastLine(latest), 140) },
            ...completionEvidence(payload),
          ],
          severity: word === "normal" ? "info" : "warn",
          notice: payload ? renderCompletionNotice(payload) : "",
          // One thread, one terminal wake: a second rule seeing this same finish does not wake again, and a
          // run merely sitting at its prompt (still live, nothing new) never reaches this branch at all.
          terminal: { thread: w.thread, key: terminalKey(latest) },
          // The run and the kind of event, so a queue sweep reporting the same finish folds into this card rather
          // than writing a second one (row 1088). `finish` is the done-and-failed ending's kind; the `exited` rule's
          // `failed` card is a different kind and always keeps its own.
          event: { runId: latest.id, kind: "finish" },
        });
        this.persist();
        continue;
      }
      if (w.minutes && now > since + Number(w.minutes) * 60_000 && live && w.state !== "alerted") {
        w.state = "alerted";
        w.alertedAt = nowIso();
        this.fired("watch", `${w.id}|overdue`, {
          thread: w.thread,
          job: latest || null,
          ...(noticeFor ? { assistantId: noticeFor } : {}),
          title: `watch overdue: ${clip(w.title, 90)}`,
          detail: `${nameOf(latest)} is still running ${minutes(now - since)} after you asked to keep an eye on it.`,
          evidence: [
            { label: "watching", value: clip(w.title, 140) },
            { label: "deadline", value: `${w.minutes}m` },
            { label: "running for", value: minutes(now - since) },
          ],
          severity: "warn",
        });
        this.persist();
      }
    }
  }

  // ---- the default settle notice ------------------------------------------------------------
  //
  // A worker's run settling is the board's news, and it used to be nobody's: a run that ended `done` changed only
  // its row, because the sentry woke the assistant on watches and on trouble (a restart, a loop, silence, a
  // question) and never on a clean completion. Landed-ready work then sat unlanded until the reader happened to
  // look. A clean run now wakes the assistant once as it settles, with the completion payload — its final message
  // included — so the landing judgement is made on evidence instead of on the card's colour. The `failed` half is
  // the separate `exited` rule (`checkExit` below): same payload, different judgement, and a threshold of its own.
  //
  // Three ways that could become noise, and the guardrail for each:
  //   * the assistant's own turn is a run too, and waking on it would answer every wake with another wake,
  //     forever. The assistant's runs are marked at creation (`assistant: true`) AND carry `ASSISTANT_THREAD`, so
  //     the identification survives a thread constant that moves later.
  //   * a settled card is emitted several times (the tree measurement, a title landing, a reload) and several runs
  //     can settle at once. One terminal key is one settle, and everything ready at a flush is ONE alert and ONE
  //     wake.
  //   * a watch on that thread is the reader asking to be told. Its notice is the one they asked for, so the
  //     default one stays silent: one run never produces two notices.

  // A run of the assistant's own: marked at creation (`assistant: true`) AND carrying a thread one of the assistant
  // records names, so the identification survives a thread constant that moves later — and covers Assistant #2's
  // turns, which are the assistant's own too and must never be judged as a worker that stopped.
  isOwnRun(job) {
    return Boolean(job && (job.assistant === true || this.isAssistantThread(job.thread)));
  }

  // A run of a worker has ended `done`. Returns the terminal key it accepted, or null when there is nothing to
  // notice. A `failed` run is the `exited` rule's, below: it needs the thread's next turn rather than a landing
  // judgement, and keeping the two rules apart is what lets a reader tune them separately.
  noteSettle(job) {
    if (!job) return null;
    // The run is judged at ITS assistant's settings: a settle in Assistant #2's tree is news for #2 whether or not
    // #1 is switched on, and #1 being off must not silence it.
    if (!this.settingsFor(this.assistantIdForJob(job) || PRIMARY_ASSISTANT).enabled) return null;
    const status = String(job.status || "");
    // `done` only. `failed` is `checkExit`; `cancelled`/`interrupted` are the gateway's or the panel's own stop,
    // which the `interrupted` rule already reports with its own reasoning, and a live card has nothing to announce.
    if (status !== "done") return null;
    if (this.isOwnRun(job)) return null;
    const key = terminalKey(job);
    if (!key) return null;
    // A card that ended before this process started is the store's history. The panel boots holding every card it
    // had, and a sweep that re-emits one (a title arriving, a reload, the boot measurement) is not a fresh finish.
    const ended = Date.parse(job.endedAt || "");
    if (!Number.isFinite(ended) || ended < this.bootedAt) return null;
    if (this.settleSeen.has(key)) return null;
    this.settleSeen.set(key, Date.now());
    if (this.settleSeen.size > 400) this.settleSeen = new Map([...this.settleSeen].slice(-200));
    this.pendingSettles.set(String(job.id || key), { id: String(job.id || key), summary: job, at: Date.now() });
    this.armSettleFlush();
    return key;
  }

  armSettleFlush(delay = 150) {
    if (this.settleTimer) return;
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.flushSettles();
    }, delay);
    this.settleTimer.unref?.();
  }

  // One pass over the settles waiting for their tree facts, and one notice for all of them. The 150 ms collection
  // is the same idea as `wake`'s: several runs ending together is one thing to read, not four.
  //
  // The job is re-read from the store rather than taken from the event's summary: the settle event is emitted
  // BEFORE the tree is measured (`jobs.settle`), and it is the measurement that writes the completion payload the
  // notice quotes. A notice that says "commits not measured" cannot answer whether a branch is ready to land.
  flushSettles(now = Date.now()) {
    if (!this.pendingSettles.size) return null;
    let fresh = new Map();
    try {
      for (const j of this.jobs.list() || []) if (j && j.id) fresh.set(String(j.id), j);
    } catch {
      fresh = new Map();
    }
    const ready = [];
    // The settles whose run was carrying a row of the same assistant's queue: they get the sweep as well as the
    // notice, and the sweep is fired AFTER the notice so the landing judgement leads the turn. Collected here,
    // before the watch check below, because a watch covering the thread is the reader's notice — it is not a
    // reason for the QUEUE to go unswept.
    const swept = [];
    let retry = false;
    for (const [id, held] of this.pendingSettles) {
      const job = fresh.get(id) || held.summary;
      const measuring = job.tree?.pending && now - Number(job.tree.at || held.at) < SETTLE_MEASURE_MS;
      if (measuring && now - held.at < SETTLE_QUEUE_MS) {
        retry = true;
        continue;
      }
      this.pendingSettles.delete(id);
      // Whose news this is decides whether it is news at all: one assistant switched off must not swallow another's
      // settle, and a queue that dropped the whole batch because #1 was off is how #2 never heard its own run end.
      const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
      if (!this.settingsFor(who).enabled) continue;
      // The queue's trigger, taken for the run's OWN assistant before any of the notice's silence rules below:
      // a watched settle, or one whose notice the batch already handled, is still a settle that carried a row.
      if (this.queueRowForJob(who, job)) swept.push({ job, who });
      // A watch on this thread is the reader's own notice, and it is about to say the same thing. Recording the
      // settle above is what keeps the re-emit that follows the watch from firing it afterwards.
      if (this.watches.some((w) => w.thread === job.thread && w.state !== "done")) {
        this.journalAdd("settle-watch", job.thread || null, `${nameOf(job)} settled — a watch covers this thread, so its notice is the watch's and this one stays unsent`);
        continue;
      }
      ready.push(job);
    }
    if (retry) this.armSettleFlush(this.settleRetryMs);
    // The notice first, then the sweep. Both are `wake()` calls in the same tick, so the panel's 150 ms coalescing
    // hands the assistant ONE turn carrying both bullets — one settle is one wake even when it is two rules.
    const filed = ready.length ? this.fireSettles(ready) : null;
    const sweeps = swept.map(({ job, who }) => this.fireQueueSweep(job, who)).filter(Boolean);
    if (filed) return filed;
    return sweeps.length ? (sweeps.length > 1 ? sweeps : sweeps[0]) : null;
  }

  // The one alert (and so the one wake) for everything that settled in a flush.
  fireSettles(runs) {
    // One alert per ASSISTANT. A settle is news for the assistant that OWNS the tree it happened in, and a batch that
    // mixed two assistants' runs would be one wake on one thread about another assistant's work -- which is exactly
    // how a second assistant's tree settled in silence while Assistant #1 was handed the report and the next turn.
    const byWho = new Map();
    for (const job of runs) {
      const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
      if (!byWho.has(who)) byWho.set(who, []);
      byWho.get(who).push(job);
    }
    const filed = [];
    for (const [who, group] of byWho) {
      const alert = this.fireSettleGroup(group, who);
      if (alert) filed.push(alert);
    }
    return filed.length > 1 ? filed : filed[0] || null;
  }

  // One assistant's half of a settle batch: the rule LEVEL is its own, the alert is stamped with it, and the wake
  // goes to its thread.
  fireSettleGroup(runs, who = PRIMARY_ASSISTANT) {
    const level = this.settingsFor(who).rules.settle || RULE_DEFS.settle?.default || "alert";
    // The claim is taken where the WAKE is decided, exactly as `fired` does it for a terminal alert: a rule the
    // reader left at `alert` or `log` never spends it, so a watch closing later can still be the one that wakes.
    const walked = [];
    for (const job of runs) {
      if ((level === "wake" || level === "act") && !this.terminalClaim(job.thread, terminalKey(job))) continue;
      walked.push(job);
    }
    if (!walked.length) return null;
    const payloadOf = (j) => j.completion || null;
    const wordOf = (j) => payloadOf(j)?.word || wordForStatus(j.status);
    const one = walked.length === 1 ? walked[0] : null;
    const title = one
      ? `${nameOf(one)} ended ${wordOf(one)}`
      : `${walked.length} runs settled: ${clip(walked.map((j) => `${nameOf(j)} ${wordOf(j)}`).join(", "), 220)}`;
    // The wake reads `[rule] title — detail`, so the detail carries only what the title does not: why it ended that
    // way and what the branch now holds. One run repeats nothing; a batch has to name each of them.
    const detail = one
      ? clip(`${payloadOf(one)?.reason ? `${payloadOf(one).reason} — ` : ""}${payloadOf(one) ? commitsLine(payloadOf(one)) : "commits not measured"}`, 600)
      : clip(
          walked
            .map((j) => {
              const p = payloadOf(j);
              return `${nameOf(j)} ended ${wordOf(j)}${p?.reason ? ` — ${p.reason}` : ""}; ${p ? commitsLine(p) : "commits not measured"}`;
            })
            .join(" · "),
          900,
        );
    // The notice is the thing the assistant decides on: the worker's own final message, what its tree holds, and
    // the report it wrote, once per run. This is the same payload a watch carries, for the same reason — kept
    // verbatim (a clip would flatten the block's own lines into one unreadable sentence).
    const noticeText = walked
      .map((j) => (payloadOf(j) ? renderCompletionNotice(payloadOf(j)) : `completion — ${nameOf(j)} ended ${wordOf(j)} (no payload was measured)`))
      .join("\n\n");
    const notice = noticeText.length > 16_000 ? `${noticeText.slice(0, 16_000)}\n… (the batch's remaining payload was cut)` : noticeText;
    const evidence = one
      ? completionEvidence(payloadOf(one))
      : walked.map((j) => ({
          label: clip(nameOf(j), 40),
          value: clip(`${wordOf(j)}${payloadOf(j) ? ` · ${commitsLine(payloadOf(j))}` : ""}`, 140),
        }));
    return this.fired("settle", walked.map((j) => j.id).join(","), {
      thread: one ? one.thread : null,
      turnId: one ? one.id : null,
      title,
      detail,
      evidence,
      severity: walked.some((j) => wordOf(j) !== "normal") ? "warn" : "info",
      notice,
      // A settle is exempt from the hourly wake budget. That budget exists to stop a noisy board spending every
      // turn, and every rule it gates (quiet, loop, failure-streak, watch) has a sibling notice or a later sweep
      // that carries the same fact. A run's finish is a single event with no second chance: left budgeted it was
      // refused with `wake-suppressed: rate limit reached`, so a settle was dropped and nobody saw it. The failed
      // run is exempt for the same reason; `checkExit` is where that one goes out.
      forceWake: true,
      // Whose news this is: the tree's owner, or the run's stamp. The wake, the rule level and the alert's own
      // `assistantId` all follow from this one line.
      assistantId: who,
      // One run's finish, named the same way every other rule names it: a batch of N settles is N endings, so only
      // the single-run notice carries the identity that folds with a watch's card (row 1088).
      event: one ? { runId: one.id, kind: "finish" } : null,
    });
  }

  // ---- starting a worker --------------------------------------------------------------------

  // A project named by the assistant: its name, its path, or a directory inside it. The registry is the
  // authority, so an invented name resolves to nothing and the spawn is refused with that reason.
  resolveProject(target) {
    const t = String(target || "").trim();
    if (!t) return null;
    const key = normPath(t);
    const projects = this.getProjects();
    const byName = projects.find((p) => String(p.name).toLowerCase() === t.toLowerCase());
    if (byName) return byName;
    const byPath = projects.find((p) => normPath(p.path) === key);
    if (byPath) return byPath;
    const inside = projects.find((p) => key.startsWith(`${normPath(p.path)}/`));
    if (inside) return inside;
    const leaf = t.split("/").filter(Boolean).pop() || "";
    return projects.find((p) => String(p.name).toLowerCase() === leaf.toLowerCase()) || null;
  }

  // ---- the spawn debt ------------------------------------------------------------------------
  //
  // A SPAWN line is a claim about the future, and the board can only show claims that came true: a worker has a
  // card, a card has a Start button. Two failures fall between those, and both were silent until this pass.
  //
  //   1. The line became a CARD and nobody clicked it. Four of those sat open for an evening (19:54, 19:57,
  //      19:58, 20:00) behind a badge number, and the reader concluded the agents had failed to spawn.
  //   2. The line became NOTHING: no job, no card, no journal entry — the charter's open question, and the
  //      reason a debt is written to disk before a line is carried out.
  //
  // Nothing here starts anything. The card is the reader's click; the watchdog only makes waiting and vanishing
  // impossible to miss.

  // One record per SPAWN line, keyed by turn + target + prompt (+ the parent ref when the line named one, because
  // `SPAWN FROM a proj | x` and `SPAWN FROM b proj | x` are two cuts and the second is not a replay of the first) so
  // the harvest and the board scan cannot record the same line twice. `outcome` starts null — owed — and becomes
  // card | job | skipped | failed | lost.
  noteSpawnIntent(job, sp, at = null) {
    const target = String(sp?.target || "");
    const prompt = clip(sp?.prompt || "", 240);
    const turnId = job?.id ? String(job.id) : null;
    // `|| null` on both sides: a record written before this key existed carries no `from` at all, and `undefined`
    // never equals `null` - which would turn every old line into a fresh cut on the first replay after an upgrade.
    const from = String(sp?.from || "").trim() || null;
    const existing = this.spawnIntents.find(
      (x) => x.turnId === turnId && x.target === target && (String(x.from || "").trim() || null) === from && x.prompt.slice(0, 80) === prompt.slice(0, 80),
    );
    if (existing) return existing;
    const item = {
      id: randomUUID().slice(0, 8),
      turnId,
      thread: job?.thread || ASSISTANT_THREAD,
      at: Number(at) || this.nowMs(),
      target,
      existing: Boolean(sp?.existing),
      // The parent the line named, when it named one: part of the line's identity, and part of what the debt owes
      // the board if the line never becomes a card or a run.
      from,
      // WHICH queue row this line is carrying out, when it named one, and WHOSE queue that row is. The id rides the
      // debt so a boot that replays the same line can ask the row whether it is already linked and re-link instead of
      // cutting a second tree for work that is already running; the assistant rides it because ids are per assistant,
      // and a replay that walked every queue could read another assistant's row of the same number and judge its tree.
      taskId: Number(sp?.taskId) > 0 ? Number(sp.taskId) : null,
      // THE ROW TOKEN (queue row 891): the row a keyless cut links, kept apart from the campaign key. A replay reads
      // either field, so a `ROW <id>` line re-links its row instead of cutting a second tree for it.
      rowId: Number(sp?.rowId) > 0 ? Number(sp.rowId) : null,
      ...(Number(sp?.taskId) > 0 || Number(sp?.rowId) > 0
        ? { assistantId: this.assistantIdForThread(job?.thread) || String(job?.assistantId || "").trim() || null }
        : {}),
      prompt,
      outcome: null,
      alertId: null,
      jobThread: null,
      reportedAt: null,
    };
    this.spawnIntents.push(item);
    if (this.spawnIntents.length > SPAWN_INTENT_CAP) this.spawnIntents.splice(0, this.spawnIntents.length - SPAWN_INTENT_CAP);
    // On disk BEFORE the line is carried out, not after: a restart in between must leave the debt visible
    // rather than a turn that reads as harvested with nothing in it.
    this.persist();
    this.writeNow();
    return item;
  }

  /**
   * THE SPAWN DEBT ONE AUDITED LINE OWES (queue row 1177), keyed the way `noteSpawnIntent` keys it: turn, target,
   * parent ref and the prompt's own head. The command audit reads it to tell a cut that HAS NOT ANSWERED from one the
   * panel already knows failed: an owed debt inside the cut window means the store may simply not have filled yet,
   * and the line is `unresolved` rather than dropped. Read-only; a line the harvest never recorded answers null.
   */
  spawnDebtOf(entry = {}) {
    const turnId = String(entry?.turn || "").trim();
    if (!turnId) return null;
    const p = entry?.parsed || {};
    const target = String(p.target || "");
    const from = String(p.from || "").trim() || null;
    const prompt = clip(p.prompt || "", 240);
    return (
      this.spawnIntents.find(
        (x) =>
          x.turnId === turnId &&
          x.target === target &&
          (String(x.from || "").trim() || null) === from &&
          x.prompt.slice(0, 80) === prompt.slice(0, 80),
      ) || null
    );
  }

  settleSpawnIntent(item, outcome, { alertId = null, jobThread = null, job = null, tree = null, branch = null } = {}) {
    if (!item) return null;
    item.outcome = outcome;
    if (alertId) item.alertId = alertId;
    if (jobThread) item.jobThread = jobThread;
    // Where the brief actually went, recorded on the debt itself. A replay at boot has to ask whether THAT tree's
    // work landed, and the job is the only thing that knows the tree and the branch — reading them back off the
    // board later means guessing which of a project's trees the line meant.
    //
    // A CUT THAT HAS NOT MADE A JOB YET CAN STILL HAVE RESOLVED ITS TREE, and that tree has to be written here too
    // (queue row's 2026-12-08 defect): a `SPAWN FROM` line whose turnover branch is asked about names the tree it will
    // stand in on the question itself, and a debt left nameless until a job exists is the debt the boot replay settled
    // "landed" with "it names no tree at all" three seconds into its own park. `tree`/`branch` are that resolution;
    // the job is still the better answer when there is one.
    const putTree = String(tree || (job ? job.cwd || job.tree?.path || job.worktreePath || "" : "") || "").trim();
    if (putTree) item.tree = putTree;
    const putBranch = String(branch || (job ? job.branch || job.branchName || "" : "") || "").trim();
    if (putBranch) item.branch = putBranch;
    this.persist();
    return item;
  }

  // THE DEBT AN ANSWERED CUT CLOSED. A `SPAWN FROM` line that asked for its turnover branch records the tree on the
  // debt (`settleSpawnIntent(..., "parked", { tree })`), the answer cuts that tree and starts the worker on it — and
  // this is the join back: the parked debt naming THAT tree is settled against the run, so a successful cut cannot
  // leave a debt parked for ever beside a live worker. One match only (the tree is the identity the question carried);
  // a debt already carrying a run is skipped, because the answer is not its answer.
  settleSpawnIntentForTree(tree, job, { branch = null } = {}) {
    const at = normPath(String(tree || ""));
    if (!at) return null;
    const item = this.spawnIntents.find((x) => String(x.outcome || "") === "parked" && !x.jobThread && x.tree && normPath(String(x.tree)) === at);
    if (!item) return null;
    const settled = this.settleSpawnIntent(item, "job", { jobThread: job?.thread || null, job, branch });
    // On disk at once: the card is answered and the run is live, and a panel lost before the debounce would replay the
    // debt as though the answer had not happened.
    this.writeNow();
    return settled;
  }

  // THE ROW A DEBT NAMES, read against the queue of the assistant whose turn wrote the line and no other.
  //
  // `taskId` rides the debt so a boot can ask the row what it is about, and the debt now carries the answer to
  // "whose row is it": `assistantId` is stamped at `noteSpawnIntent` from the turn, with its thread as the fallback.
  // A walk over every queue used to answer this, and it returned the FIRST queue holding the number - so a replayed
  // SPAWN IN could take another assistant's row, and its tree, and judge THIS brief's work against it. An id that
  // cannot be scoped returns nothing: the caller leaves the debt owed rather than guessing a tree. Read-only, and a
  // missing queue file is not an error - the caller treats "no row" as "nothing recorded", never as "no work".
  spawnDebtRow(taskId, assistantId = null) {
    const id = Number(taskId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const rec = this.assistantRef(assistantId);
    if (!rec) return null;
    try {
      const file = this.queuePathOf(rec);
      if (!file) return null;
      return readQueueFile(file).tasks.find((t) => Number(t.id) === id) || null;
    } catch {
      return null;
    }
  }

  // WHICH ASSISTANT WROTE THE LINE a debt belongs to: the stamp taken at `noteSpawnIntent`, then the turn's thread,
  // which is an assistant's own by construction (the watchdog only re-reads `isAssistantThread`). Null when neither
  // answers, and a null owner means the debt's row cannot be read at all - never "take the first queue that has it".
  spawnDebtOwner(it = {}) {
    const stamped = String(it?.assistantId || "").trim();
    if (stamped && this.assistantRef(stamped)) return stamped;
    const byThread = this.assistantIdForThread(it?.thread);
    return byThread && this.assistantRef(byThread) ? byThread : null;
  }


  // WHERE A SPAWN IN DEBT'S TREE IS, AS A PATH - the question `judgeLanded` cannot answer for itself.
  //
  // A SPAWN IN may name its tree the way a person writes one: a bare worktree directory name (`baseLabel-9b043b`),
  // not a path. `judgeLanded` stats whatever string it is handed relative to this process's cwd, so a bare name read
  // as GONE - and gone settles a debt as landed. Measured 2026-12-02: two SPAWN IN lines naming `baseLabel-9b043b`
  // were settled as "already landed - its tree is gone" while the row's four commits waited.
  //
  // Resolved here with the resolution the CUT uses (lib/spawn-target.js: the row's own `worktree`, then git's
  // worktree list for the project, one match wins), and scoped to the project the debt is about, so a name that
  // belongs to ANOTHER project's tree is never read as this one. A full path is returned exactly as written: a path
  // that is gone is still a tree that is gone, and this must not soften that verdict.
  //
  // `{ok: false}` is not a landing and not a guess: the caller leaves the debt OWED and says why in the journal.
  async replayTreeFor(it = {}) {
    // A full path anywhere in the record wins, and is judged exactly as it stands: a path that is gone is a tree
    // that is gone, and this must not soften that verdict. Only a NAME has to be resolved.
    const recorded = [it.tree, it.existing ? it.target : ""].map((s) => String(s || "").trim()).filter(Boolean);
    const asked = recorded.find(isAbsoluteish) || recorded[0] || "";
    if (!asked) return { ok: false, why: "it names no tree at all", asked };
    if (isAbsoluteish(asked)) return { ok: true, path: asked, resolved: false, why: null, asked };
    // The row the line named, in either form: a leading task id or the `ROW <id>` token (queue row 891).
    const debtRow = Number(it.taskId) > 0 ? Number(it.taskId) : Number(it.rowId) > 0 ? Number(it.rowId) : 0;
    const row = debtRow ? this.spawnDebtRow(debtRow, this.spawnDebtOwner(it)) : null;
    const namedProject = String(row?.project || "").trim();
    let home = this.resolveProject(namedProject) || this.resolveProject(asked);
    if (!home && namedProject) return { ok: false, why: `its row names project ${namedProject}, which this panel does not have`, asked };
    const projects = this.getProjects() || [];
    // A bare worktree name names no project. One registered project is unambiguous; several are not, and a name is
    // never matched across them, because the tree that answered could be another project's work entirely.
    if (!home && projects.length === 1) home = projects[0];
    if (!home) {
      const howMany = projects.length ? `${projects.length} projects are` : "no project is";
      return { ok: false, why: `${asked} is a bare worktree name and ${howMany} registered, so there is no one project to look for it in`, asked };
    }
    // `SPAWN IN <project>` means the project's own checkout: the cut rewrites that target to its path, and a debt
    // that names a project means the same tree.
    if (normPath(home.name) === normPath(asked)) return { ok: true, path: home.path, resolved: true, how: "the project's own checkout", asked };
    // The row's own worktree first, but ONLY when it is the tree this name means: the rename case the whole
    // resolution exists for keeps the six-hex tag, so a renamed tree still ties to the name. A row whose worktree
    // ties to nothing on the line is a row that moved on, and judging THAT tree would settle this debt against
    // another brief's work (the mirror image of the bug this fixes). The name itself is asked second, and asked at
    // all, because a row can have been written before its tree was linked.
    const fromRow = String(row?.worktree || "").trim();
    const want = nameParts(asked);
    const rowParts = fromRow ? nameParts(fromRow) : null;
    // The same name, or the same six-hex tag (the one part a rename keeps). Nothing looser: a sibling slug is not
    // this tree, and judging it would settle this debt against another brief's work.
    const tied = Boolean(rowParts && want && (rowParts.base === want.base || (want.tag && rowParts.tag === want.tag)));
    const tried = [];
    let last = null;
    for (const target of [tied ? fromRow : "", asked]) {
      if (!target || tried.includes(target)) continue;
      tried.push(target);
      const res = await resolveExistingTarget({ target, project: home, projects: [home] });
      if (res.ok) return { ok: true, path: res.path, branch: res.branch || null, resolved: Boolean(res.resolved), how: res.how || null, asked };
      last = res;
    }
    return { ok: false, why: `${last?.error || `${asked} could not be resolved to a worktree`} (looked in ${home.name})`, asked };
  }

  // A SPAWN IN whose tree could not be resolved is NOT a landing: the debt stays owed and the journal says why, once
  // per reason per debt (the pass runs every minute, and a line a minute is noise rather than a record). Nothing is
  // settled, so the digest keeps advertising it and the line can still be carried out.
  replayHeld(it = {}, why = "") {
    const key = `${it.id || it.target || ""}:${why}`;
    if (!this.replayHeldSaid) this.replayHeldSaid = new Set();
    if (this.replayHeldSaid.has(key)) return null;
    this.replayHeldSaid.add(key);
    if (this.replayHeldSaid.size > 120) this.replayHeldSaid = new Set([...this.replayHeldSaid].slice(-60));
    const what = `${it.existing ? "SPAWN IN" : "SPAWN"} ${clip(it.target || "(no target)", 60)}`;
    return this.journalAdd(
      "replay-unresolved",
      it.thread || null,
      `replay held: ${what} was owed for turn ${it.turnId || "unknown"}, and its tree could not be resolved (${why}), so the debt stays owed and nothing was settled`,
    );
  }

  // ---- the replay a boot must NOT make ---------------------------------------------------------
  //
  // A SPAWN debt that is still owed (or already reported lost) is a line the next turn is invited to carry out
  // again: that is the replay. The failure it causes is a boot that restarts a brief whose work is already on main -
  // another worker on the same job, another harvest, and the same restart asked for again. So before a lost intent
  // can be replayed, its own tree answers one question: has this brief's work already landed?
  //
  // The answer is patch-id / tree equality against main, never "ahead by N" (see ./assistant/landed.js), and the
  // three skips are: the tree is gone, the work is on main, or the PR reads MERGED. A skip is settled as "landed"
  // with the evidence in the journal, so the digest stops advertising it and nothing starts.
  // "Gone" is not only a missing path: a `.worktrees/` entry removed while its EMPTY directory stayed behind
  // still passes `existsSync`, and git there answers for the PRIMARY checkout, so landed.js asks whether the
  // directory is a tree of its own (./own-tree.js) before it asks git anything.
  async skipLandedReplays({ now = Date.now(), force = false } = {}) {
    if (!force && this.landedCheckAt && now - this.landedCheckAt < 60_000) return [];
    const candidates = this.spawnIntents.filter((it) => !it.outcome || it.outcome === "lost");
    if (!candidates.length) return [];
    if (this.landedChecking) return [];
    this.landedChecking = true;
    this.landedCheckAt = now;
    const out = [];
    try {
      for (const it of candidates.slice(-8)) {
        const project = this.resolveProject(it.target);
        let tree = String(it.tree || (it.existing ? it.target : "") || "").trim();
        // A SPAWN IN may name its tree with a bare worktree directory name, and judging THAT string stats it
        // relative to this process's cwd: a live tree reads as gone, and gone settles the debt as landed. Resolved
        // to the path the cut would start in BEFORE the verdict (see `replayTreeFor`); a name that cannot be
        // resolved is left owed and named in the journal, because a guess here settles the wrong brief.
        if (it.existing) {
          const where = await this.replayTreeFor(it);
          if (!where.ok) {
            this.replayHeld(it, where.why);
            continue;
          }
          tree = where.path;
        }
        // A FROM DEBT'S TREE IS RESOLVED BY ITS CUT, and a debt that names none is NOT evidence of a landing. The
        // harvest writes the debt BEFORE it carries the line out, so a sentry pass during the cut's own await reads
        // exactly this state: a `SPAWN FROM` line parked on its turnover question, the tree not yet on the record. The
        // old `tree = ""` fell through `ownTree` as "it names no tree at all", and `gone` settled the debt landed -
        // measured 2026-12-08, two `SPAWN FROM origin/main` lines settled "landed" three seconds before their own
        // parks landed, with the container cut after the answer and no job ever started. It stays owed, and the hold
        // says why once.
        if (!it.existing && !String(it.tree || "").trim() && String(it.from || "").trim()) {
          this.replayHeld(it, "it names no tree at all - a SPAWN FROM debt names no tree until its cut resolves one, so nothing here can be called landed");
          continue;
        }
        let verdict;
        try {
          verdict = await judgeLanded({ tree: tree || null, branch: it.branch || null });
          // A tree with work main does not hold is only a skip when its PR says it landed: a squash-merge rewrites
          // the patch, so `git cherry` cannot see it and the PR is the record that can.
          if (!verdict.landed && !verdict.gone) {
            const head = verdict.branch || it.branch || null;
            const pr = head ? await mergedPr(tree || project?.path || null, head) : null;
            if (pr) verdict = { ...verdict, landed: true, why: `its PR${pr.number ? ` #${pr.number}` : ""} reads MERGED`, evidence: "pr" };
          }
        } catch (e) {
          // A git or gh failure is not evidence of landing: leave the debt exactly as it was and say nothing.
          this.onLog(`assistant: could not judge spawn ${it.id} against main: ${String((e && e.message) || e)}`);
          continue;
        }
        // `gone` is a skip in its own right — the verdict ./assistant/landed.js returns when the debt's tree is
        // missing, or is a leftover directory whose git answers for the PRIMARY checkout. Settling it is the whole
        // point: before this, `gone` was computed, then dropped here, so the debt stayed owed and every boot
        // re-advertised it. Nothing can be replayed into a tree that is not there.
        if (!verdict.landed && !verdict.gone) continue;
        it.outcome = "landed";
        it.landedAt = nowIso();
        it.landedWhy = clip(verdict.why, 240);
        const what = `${it.existing ? "SPAWN IN" : "SPAWN"} ${clip(it.target || "(no target)", 60)}`;
        this.journalAdd(
          "replay-skipped",
          it.thread || null,
          `replay skipped: already landed — ${what} was owed for turn ${it.turnId || "unknown"}, and ${verdict.why}, so nothing was started${verdict.branch && verdict.base ? ` (${verdict.branch} against ${verdict.base})` : ""}`,
        );
        out.push(it);
        // One write per skip: a crash between two of them leaves the rest owed and they are judged again on the
        // next pass, which is the safe direction.
        this.persist();
        this.writeNow();
      }
    } finally {
      this.landedChecking = false;
    }
    if (out.length) {
      this.persist();
      this.emit();
    }
    return out;
  }

  // The two watchdogs, both on the injected clock. Called from `tick()`, so a card that sat unclicked and a line
  // that produced nothing are found by the sentry's own pass instead of by the reader noticing.
  checkSpawns(list = []) {
    const now = this.nowMs();

    // (1) A card still open after the window. One escalation per card: `idleAlertedAt` rides in the persisted
    // alert, so a restart does not shout twice and a reader who dismisses the escalation is not nagged hourly.
    for (const a of this.alerts) {
      if (a.status !== "open" || !a.spawn || a.idleAlertedAt) continue;
      const at = Date.parse(a.at || "") || 0;
      if (!at || now - at < SPAWN_WATCH_MS) continue;
      const prompt = String(a.spawn.prompt || "");
      const turn = a.spawn.turnId || null;
      const detail = `turn ${turn || "unknown"} proposed “${clip(prompt, 60)}” — the card has waited ${minutes(now - at)} for a click and nothing has started.`;
      this.fired("spawnidle", a.id, {
        thread: a.spawn.thread || null,
        turnId: turn,
        title: "spawn card unclicked for 2m",
        detail,
        evidence: [
          { label: "turn", value: turn || "unknown" },
          { label: "prompt", value: clip(prompt, 60) },
          { label: "waiting", value: minutes(now - at) },
          { label: "card", value: a.id },
        ],
        severity: "warn",
      });
      a.idleAlertedAt = new Date(now).toISOString();
      this.persist();
    }

    // (2) A line that became nothing. The harvest records the debt before it carries the line out; this scan is
    // the other half — a turn whose SPAWN line the harvest never read at all, because the stream can deliver
    // the last paragraph after the job was marked done and the turn is then marked harvested with the line
    // still only in its console. Re-reading is safe: `noteSpawnIntent` returns the record it already has.
    //
    // Only turns that ended inside this process's own watch: a panel up for a week would otherwise alert about
    // a week of history on every restart. The grace covers a restart in the two minutes a debt may still settle.
    const turns = (list || [])
      // EVERY assistant's thread, not just #1's: this scan used to read `j.thread === ASSISTANT_THREAD`, so a turn
      // Assistant #3 wrote was never re-read - the two long SPAWN lines of 2026-11-28 were #3's, and the one pass
      // that would have found them was blind to its thread.
      .filter((j) => j && this.isAssistantThread(j.thread) && !isLive(j))
      .map((j) => ({ j, ended: endedAtMs(j) }))
      .filter((x) => x.ended && x.ended >= this.bootedAt - SPAWN_WATCH_MS && now - x.ended >= SPAWN_WATCH_MS)
      .sort((a, b) => b.ended - a.ended)
      .slice(0, 20);
    for (const { j, ended } of turns) {
      // A turn whose console has not moved since the last read is not re-parsed on every five-second pass.
      const sig = `${(j.lines || []).length}|${(j.lines || []).slice(-1)[0]?.at || 0}`;
      if (this.spawnScanned.get(j.id) === sig) continue;
      this.spawnScanned.set(j.id, sig);
      if (this.spawnScanned.size > 80) this.spawnScanned = new Map([...this.spawnScanned].slice(-40));
      let acts = null;
      try {
        acts = parseActions(turnProse(j.lines));
      } catch {
        acts = null;
      }
      // THE WATCHDOG'S OWN PARSE IS AUDITED THE SAME WAY. This is the turn the harvest never read: the line is
      // only in its console. Journalling it here (idempotent by line id) puts it in the one store the board reads,
      // and the read-back then says whether anything exists behind it. Nothing is started: this is a read and a
      // record, not a replay.
      if (acts) {
        try {
          this.journalCommandIntents(j, acts, turnProse(j.lines));
          this.reconcileCommandAudit(j);
        } catch (err) {
          this.journalAdd("command-audit-failed", j.thread || null, `turn ${j.id}: the watchdog could not audit its command lines - ${reasonOf(err)}`);
        }
      }
      const before = new Set(this.spawnIntents.map((x) => x.id));
      for (const u of acts?.unparsed || []) {
        if (u.kind !== "spawn") continue;
        this.journalSpawnIntakeLine(j, u);
        // A TURN THE HARVEST NEVER SAW END IS THE SAME SILENCE (queue row 1100): this pass is the only reader the
        // line ever gets, so it wakes the author too. Deduped by turn and line inside the door and stamped on the
        // audit entry above, so a re-read of a turn the harvest DID read is still one wake.
        this.wakeUnparsedSpawn(j, u);
      }
      for (const sp of acts?.spawn || []) {
        const intent = this.noteSpawnIntent(j, sp, ended);
        // A line this pass is the FIRST to record had no harvest record of its own (the turn ended around a
        // restart). The debt existed on disk already; this is the journal line that says the line was read at all.
        if (intent && !before.has(intent.id)) {
          this.journalAdd(
            "spawn-owed",
            j.thread || null,
            `turn ${j.id}: SPAWN ${clip(sp.target || "(no target)", 80)}${Number(sp.lineLength) > 0 ? ` (line ${Number(sp.lineLength)} chars)` : ""} was read by the watchdog, not by the harvest - it owes a run or a card and nothing existed yet`,
          );
        }
      }
    }

    // A debt older than the window with no outcome: the line is lost, and saying so is the whole point.
    //
    // THE CUT'S OWN WINDOW, NOT THE CARD'S TWO MINUTES (queue row 1177). A SPAWN's job registers two to several
    // minutes after its turn, and marking the debt `lost` at two is what lets a boot replay a line whose cut is
    // still running - a second worker on the same row. "Lost" is a verdict, and a verdict waits the window a cut
    // is known to take; the unclicked-card half above keeps its own two minutes, because a card is not a cut.
    for (const it of this.spawnIntents) {
      if (it.outcome) continue;
      if (now - Number(it.at || 0) < SPAWN_CUT_WINDOW_MS) continue;
      const what = `${it.existing ? "SPAWN IN" : "SPAWN"} ${clip(it.target || "(no target)", 60)}`;
      const detail = `turn ${it.turnId || "unknown"} wrote ${what} and neither a worker nor a card exists for it ${minutes(now - it.at)} later`;
      this.fired("spawnlost", it.id, {
        thread: it.thread || null,
        turnId: it.turnId || null,
        title: "a SPAWN line produced nothing",
        detail: `${detail} — it asked for “${clip(it.prompt, 60)}”.`,
        evidence: [
          { label: "turn", value: it.turnId || "unknown" },
          { label: "line", value: what },
          { label: "prompt", value: clip(it.prompt, 60) },
          { label: "waiting", value: minutes(now - it.at) },
        ],
        severity: "bad",
      });
      it.outcome = "lost";
      it.reportedAt = new Date(now).toISOString();
      this.persist();
    }
  }

  // ---- the files a turn holds, and the two lines that hand them on -------------------------------
  //
  // The chain this closes: the reader drops a file on the reply box, POST /api/attachments stores it
  // under config.attachmentsDir and answers with its ABSOLUTE PATH, the page appends `Attachment: <path>
  // — read_file it before answering.` to the reader's message, and the assistant reads that message and
  // writes a SPAWN line. The worker it started used to get the brief and nothing else: a file the reader
  // attached "for the worker" reached the assistant and stopped there. This is the middle.
  //
  // A MESSAGE line is the second door out of the same turn, and it carried words only — an assistant's own
  // attachments stopped at the assistant. Both lines now read the same three sources through this one gate.
  //
  // THREE SOURCES, ONE ANSWER. A turn's attachments are the ones the store recorded on it (a reply and a
  // steer both carry a list), the ones the page appended to the message the turn was started with, and
  // the ones the line being read wrote itself. All three are text or records somebody else produced, so
  // all three go through the same gate before anything is handed on.
  //
  // THE BOUNDARY, and it is not negotiable: only a path INSIDE config.attachmentsDir may be inherited.
  // Every other path is dropped — and said, in the receiver's input, on its card and in the journal —
  // because a line must never be able to hand anything an arbitrary file by writing `Attachment: <path>`
  // in its own text. That is also why the written line's own Attachment: lines are STRIPPED and rebuilt
  // rather than trusted: the block the receiver gets is the panel's, made of paths the panel stored, so a
  // line an assistant wrote cannot smuggle a path past the gate by dressing it up in the browser's own
  // format. `written` is that line's text, and it comes back with those lines taken out; nothing else in
  // it is touched.
  turnInheritance(job, written = "") {
    const dir = this.attachmentsDir;
    const recorded = inheritAttachments(job?.attachments, dir);
    const message = inheritAttachments(parseAttachmentBlock(job?.prompt || ""), dir);
    const claimedText = stripAttachmentLines(String(written ?? ""));
    const claimed = inheritAttachments(claimedText.found, dir);
    const merge = (...lists) => {
      const seen = new Set();
      const out = [];
      for (const a of lists.flat()) {
        const key = String(a?.path || "").toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(a);
      }
      return out;
    };
    return {
      // The text with the writing line's own Attachment: lines gone, everything else byte for byte as written.
      text: claimedText.text,
      // What the turn claims, split by the gate. `say` and `startSpawn` run the same gate again over the
      // lists before anything is written or sent, so a spec that reached them some other way (the
      // /api/assistant/spawn route takes one) cannot skip it.
      keep: merge(recorded.keep, message.keep, claimed.keep),
      dropped: merge(recorded.dropped, message.dropped, claimed.dropped),
    };
  }

  // A SPAWN line: the prompt the child is given, and the files (and refusals) it carries.
  spawnInheritance(job, sp) {
    const turn = this.turnInheritance(job, sp?.prompt);
    return { prompt: turn.text, keep: turn.keep, dropped: turn.dropped };
  }

  // ---- the files a MESSAGE line hands on ----------------------------------------------------------
  //
  // A MESSAGE line was the one hand-over in the grammar that carried words only: the Director's turn was
  // handed an image, and the assistant it messaged — and the worker that assistant then starts — never saw
  // the file, because `say()` was called with the sentence and nothing else. The same three sources a SPAWN
  // reads are the answer here, through the same gate, for the same reason: an assistant messaging an
  // assistant is the panel handing a file on, and only a path the panel stored may be handed on.
  //
  // The written text comes back stripped of its own Attachment: lines, so the receiver's prompt carries the
  // panel's block (built at `say`, from verified paths) and never a line another assistant typed into the
  // message. A line that is ONLY such a line has no words left, and the caller refuses it by name.
  messageInheritance(job, text) {
    return this.turnInheritance(job, text);
  }

  // A SPAWN line in `ask` mode: one card, with everything the reader needs to judge it before any git
  // command runs — the project, where the tree goes, and the exact prompt the worker would get.
  addSpawnAlert(sp, { turn = null, assistantId = PRIMARY_ASSISTANT } = {}) {
    const project = this.resolveProject(sp.target);
    // The parent a `SPAWN FROM` named. It is part of the card's identity: two lines asking for the same work on
    // different parents are two different cuts, and a key that ignored the ref would hand the second one the first
    // one's card - which would then cut from a branch nobody asked for on the press.
    const fromRef = String(sp.from ?? "").trim() || null;
    const key = `spawn|${normPath(sp.target)}|${fromRef ? `${fromRef}|` : ""}${sp.prompt.slice(0, 40)}`;
    const already = this.alerts.find((a) => a.key === key && a.status === "open");
    if (already) return already;
    const where = sp.existing ? "that tree as it is" : "a new worktree under .worktrees/";
    const alert = {
      id: randomUUID().slice(0, 8),
      key,
      rule: "spawn",
      severity: "info",
      thread: null,
      turnId: null,
      title: sp.existing
        ? `start a worker in ${clip(project?.name || sp.target, 60)} (no new worktree)`
        : `create a worktree in ${project?.name || sp.target}${fromRef ? ` from ${clip(fromRef, 40)}` : ""}`,
      detail: `${where}${fromRef ? `, cut from ${fromRef}` : ""} · the worker is asked: ${clip(sp.prompt, 240)}`,
      evidence: [
        { label: "project", value: project?.name || `${sp.target} (not on the board)` },
        { label: "where", value: where },
        // The parent the tree would be cut from, before the press: the card is judged on where the work lands, and a
        // named parent is the whole reason this SPAWN differs from a plain one.
        ...(fromRef ? [{ label: "cut from", value: fromRef }] : []),
        // The name the tree will carry, when the line gave it one: the reader is judging the cut, and its name is
        // the part they read on the board afterwards.
        ...(String(sp.phrase ?? "").trim() ? [{ label: "named", value: `${String(sp.phrase).trim()}-<tag>` }] : []),
        { label: "prompt", value: clip(sp.prompt, 180) },
        // The reader attached a file to the message this line came from: the card says the worker will be handed
        // it, because that is part of what the reader is judging.
        ...(Array.isArray(sp.attachments) && sp.attachments.length
          ? [{ label: "attachments", value: sp.attachments.map((a) => a.name).join(", ").slice(0, 160) }]
          : []),
        { label: "model", value: "gateway default" },
      ],
      at: this.atIso(),
      status: "open",
      level: "alert",
      // WHICH assistant proposed this card, stamped for #1 as well (the spawn strip is filtered on it). The record
      // inside `spawn` keeps its own rule — only an extra assistant is stamped there, because the press path reads a
      // missing stamp as #1 — but this alert is the row the page draws, so it always names its owner.
      assistantId: String(assistantId || PRIMARY_ASSISTANT),
      // Which turn proposed this card. The head shows the assistant's own thread when it is set, and the
      // watchdog names the turn when the card sits unclicked — the difference between "a worker I meant to
      // start" and "four cards from one evening".
      turnId: turn?.id || null,
      spawn: {
        // The tree the line named, not the project: a card has to start the worker where the reader read that it
        // would. Only a bare project name — the project's own checkout — is rewritten to that checkout's path; a
        // directory, a worktree directory name or a branch stays exactly as written, and the server resolves it
        // against git's worktree list (lib/spawn-target.js) so a renamed tree is still found.
        target: project && normPath(project.name) === normPath(sp.target) ? project.path : String(sp.target),
        project: project?.name || null,
        existing: Boolean(sp.existing),
        // The parent ref this cut starts from, when the line named one (`SPAWN FROM <ref> <project>`). It travels with
        // the card because the press is what cuts: a card that forgot the ref would start the worker from the
        // checkout's branch, which is the one thing the line said not to do.
        from: fromRef,
        // THE PHRASE the tree is named with (row 796). A card is a detour: the press is what cuts, so a card that
        // forgot the phrase would cut a tree named after the brief instead of the name the line asked for. Checked
        // again at `startSpawn`, on the press, like every other field this card carries.
        phrase: String(sp.phrase ?? "").trim() || null,
        // THE KIND the line stated. A card is a detour and the press is what cuts: a card that dropped the word would
        // refuse the press for a missing KIND (or cut as nothing), so it travels with the same sentence the line carried.
        kind: String(sp.kind ?? "").trim().toLowerCase() || null,
        prompt: sp.prompt,
        // The SPAWN line's own length, so the ephemeral card and the press that starts it say the same thing the
        // journal does about which line this was.
        lineLength: Number(sp?.lineLength) > 0 ? Number(sp.lineLength) : null,
        // The queue row the line named, if any. A card is a detour: the row is linked when the press actually
        // cuts the job, not when the assistant wrote the line, so the id has to travel with the card.
        taskId: Number(sp?.taskId) > 0 ? Number(sp.taskId) : null,
        // …and the `ROW <id>` form of the same fact (queue row 891): a keyless cut that still links its row. The
        // press must link the same row without turning the id into the campaign key the line left alone.
        rowId: Number(sp?.rowId) > 0 ? Number(sp.rowId) : null,
        // HOW THAT ROW WAS NAMED (queue row 1201): `prose` when the brief named it rather than the grammar, so the press
        // does not re-resolve, does not let the row's tree re-point the cut and does not read the row's kind as a gate.
        rowSource: String(sp?.rowSource || "").trim() || null,
        turnId: turn?.id || null,
        thread: turn?.thread || null,
        // WHICH assistant proposed this card. A card is pressed by the reader, possibly much later, and the press
        // must be judged at the settings of the assistant that asked for it — its spawn switch and its whitelists.
        // Stamped ONLY for an extra assistant: a card Assistant #1 makes stays byte-identical to the record the panel
        // wrote before assistants had settings of their own, and the press path reads a missing stamp as #1.
        ...(String(assistantId || PRIMARY_ASSISTANT) === PRIMARY_ASSISTANT ? {} : { assistantId: String(assistantId) }),
        // The TODO lines the assistant wrote under this SPAWN: they are the tree's list, and they are seeded when the
        // card is actually started (this alert is the ask-mode detour — nothing has been cut yet, so there is no tree
        // to key them on).
        todos: Array.isArray(sp.todos) ? sp.todos.map(String) : [],
        // The files this SPAWN hands the worker, and the ones it refused. A card is a detour, not a different act:
        // the press has to start the same run the auto path would have, so both lists travel WITH the card — and
        // `startSpawn` puts them through the gate again on the press, the way it does for any spec.
        attachments: Array.isArray(sp.attachments) ? sp.attachments : [],
        attachmentDropped: Array.isArray(sp.attachmentDropped) ? sp.attachmentDropped : [],
      },
    };
    this.alerts.push(alert);
    if (this.alerts.length > ALERT_CAP) this.alerts.splice(0, this.alerts.length - ALERT_CAP);
    this.journalAdd("spawn-draft", null, `${alert.title}: ${clip(sp.prompt, 140)}`);
    // The card now exists and nothing else does: no job, no thread, no row. Arm the one check that will look
    // at it again (see the spawn watchdog below).
    this.armSpawnWatch(alert);
    this.persist();
    this.emit();
    return alert;
  }

  /**
   * Make a tree this assistant started in its own, once, and only when nobody else owns it. The reader's existing
   * answer always wins -- a handover is theirs to undo -- and Assistant #1 needs no record, because absence IS #1.
   * A tree the panel cannot place in a project has no owner key, so nothing is written and the run's own stamp still
   * routes its wakes.
   */
  claimTreeFor(job, assistantId) {
    const tree = jobTreePath(job) || null;
    const who = String(assistantId || "").trim();
    if (!this.locks || !tree || !who) return null;
    const project = job?.project || job?.origin?.project || this.projectNameFor(tree);
    if (!project) return null;
    const had = this.ownerOfTree({ path: tree, project, branch: job?.branch || null });
    if (had) return { ok: true, key: null, owner: had, changed: false };
    if (who === PRIMARY_ASSISTANT) return null;
    const out = this.locks.setOwner({ project, path: tree, branch: job?.branch || null }, who);
    if (out?.ok && out.changed) {
      this.journalAdd("spawned", job?.thread || null, `${tree} is ${who}'s worktree now -- its wakes go to that assistant`);
      this.persist();
    }
    return out;
  }

  pendingSpawn(id) {
    const a = this.alerts.find((x) => x.id === id);
    return a && a.status === "open" && a.spawn ? a.spawn : null;
  }

  /**
   * THE ROW A KEYLESS CUT'S BRIEF NAMES IN PROSE (queue row 1201).
   *
   * A line whose grammar names no row may still name one in its brief - "land row #1201", "the row this answers is
   * #1201" - and before this the cut started a run that the row never learned about: no thread, no run, no attempt,
   * and the row sat queued under a live worker until a hand edited it. The brief is read by `rowClaimIn`, which knows
   * the shapes that are NOT a claim (a row the brief keeps out of, a row that owns a file, one already finished).
   *
   * THE ANSWER IS NOT A GATE. Unlike `ROW <id>`, a prose mention does not refuse the cut: a brief that names a
   * finished row still has work to do, so the cut proceeds and only the LINK is withheld - and the orphan record says
   * which row was seen and why it was not linked. The link itself happens only when the row check would accept it, so
   * a mention can never park, refuse or re-point a cut.
   *
   * READ ONLY: it reads the queue and the runs API, and starts nothing.
   * @returns {Promise<{id:number|null, row:object|null, ids:number[], claimed:number[], refused:number[], why:string, refusal:object|null}>}
   */
  async proseRowFor(who, prompt = "") {
    const claim = rowClaimIn(prompt);
    const base = { id: null, row: null, ids: claim.ids, claimed: claim.claimed, refused: claim.refused, why: "", refusal: null };
    if (!claim.ids.length) return { ...base, why: "the brief names no row" };
    const list = (ids) => ids.map((id) => `#${id}`).join(", ");
    if (!claim.claimed.length) {
      return { ...base, why: `the brief names ${list(claim.ids)}, and every one of them is named as a row it is not about (a row to keep out of, one that owns a file, or one already finished)` };
    }
    if (claim.claimed.length > 1) {
      return {
        ...base,
        why: `the brief names ${list(claim.claimed)}, and a cut links ONE row - a brief that names several claims none, so name the one it serves with \`ROW <id>\``,
      };
    }
    const id = claim.claimed[0];
    const rec = this.assistantRef(who);
    if (!rec) return { ...base, why: `this panel has no assistant ${who}, so #${id} has no queue to be read against` };
    let row = null;
    try {
      row = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === id) || null;
    } catch {
      row = null;
    }
    if (!row) return { ...base, why: `${rec.name}'s queue holds no #${id}` };
    // THE ROW CHECK HAS THE LAST WORD ON THE LINK, and its refusal is recorded rather than thrown.
    const deadRunIds = await this.deadRunIdsFor(rec, id);
    const refusal = this.taskRowCheck(rec, id, { tree: null, deadRunIds, rowToken: false });
    if (refusal) return { ...base, row, refusal, why: sentenceOf(refusal) };
    return { ...base, id, row };
  }

  /**
   * THE LINE'S OWN GATES, asked before anything is cut: the two rows it names, the KIND, the row's KIND, the phrase
   * and the budget. `startSpawn` throws what this returns; the dry run (POST /api/assistant/spawn-check {line})
   * reports it instead. One function, so the sentence a writer is promised before it writes is the sentence the cut
   * gives after it does - the drift the dry run exists to make impossible.
   *
   * MUTATES `spec`, deliberately: the ids are normalised onto it, the kind is lowercased and set, a missing phrase is
   * filled from the row's title, the budget is resolved from the line or the row, and the parent ref is trimmed. Every
   * caller - the harvest, a pressed card, the spawn route and the dry run - wants exactly those normalisations before
   * it cuts, or before it answers what the cut would do.
   *
   * READ ONLY: it reads the queue and nothing else. It starts nothing, writes nothing and cuts nothing.
   *
   * @returns {{refusal:object|null, taskId:number|null, rowTokenId:number|null, linkedId:number|null, taskRow:object|null}}
   *   `refusal` is `{code, reason, remedy, plain?}` - `plain` marks a sentence that is thrown without the
   *   "refused, no tree cut:" prefix, which is what the phrase refusal has always been.
   */
  spawnSpecPrep(spec, { who = PRIMARY_ASSISTANT } = {}) {
    // The row this SPAWN carries out, if it named one: checked HERE, before anything is cut, because a card is
    // pressed later than it was written and the row may have finished, moved or vanished in between. A refusal
    // throws before the spawner runs, so nothing is cut and no run is started.
    const taskId = Number(spec.taskId) > 0 ? Number(spec.taskId) : null;
    spec.taskId = taskId;
    // THE ROW TOKEN (queue row 891). `ROW <id>` names the queue row this line answers without making the id the
    // campaign key: a cut whose `task <id>` is already filed by another project can stay keyless and still link the
    // row at the cut. Two ids on one line are two rows - the line is refused by name rather than one of them being
    // chosen silently, because a wrong link is worse than no link.
    const rowTokenId = Number(spec.rowId) > 0 ? Number(spec.rowId) : null;
    spec.rowId = rowTokenId;
    if (taskId && rowTokenId && taskId !== rowTokenId) {
      const reason = `this SPAWN names two rows: #${taskId} leads it and ROW ${rowTokenId} follows - a line answers ONE row, and the two forms are not a campaign key plus a link`;
      return {
        refusal: {
          code: "row-two-ids",
          reason,
          remedy: `name one row: keep \`#${taskId}\` and drop \`ROW ${rowTokenId}\`, or write \`ROW ${rowTokenId}\` alone to link that row without filing the cut under \`task ${taskId}\``,
        },
      };
    }
    // The row this line LINKS, and whether the id is also the campaign key. `taskId` alone is both; `ROW <id>` is the
    // link only, so every lookup that names the row reads this one value while the campaign key stays exactly as a
    // keyless line's.
    const linkedId = taskId || rowTokenId;
    // THE ASSISTANT A QUALIFIED ID NAMED (`ROW task assistant-3#12`). Its own queue answers, so the row read below is
    // taken from THAT queue when it is this one, and skipped entirely when it is not: the row check in `cutForRow`
    // refuses a line naming another assistant's queue by name, and comparing this line's KIND against a same-numbered
    // row of the author's queue first would answer the wrong obstacle about the wrong row.
    const rowAssistant = String((rowTokenId ? spec.rowAssistant : spec.taskAssistant) ?? "").trim().toLowerCase() || null;
    // THE ROW this SPAWN carries, read ONCE. Three questions are asked of the same record below: the kind its tree
    // needs, the phrase fallback when the line spelled none, and the TREE the row already had (lib/spawn-reuse.js
    // keys a cut on the row, not on words shared between briefs). One read means the three cannot disagree about
    // which row this is.
    let taskRow = null;
    if (linkedId) {
      try {
        // THE ASKING ASSISTANT'S QUEUE AND NO OTHER. `assistantRef` is the exact lookup: `assistantRecord` falls back
        // to Assistant #1 for an id it does not know, and a line stamped with an unknown assistant would then read
        // #1's row of the same number and cut into ITS tree. An id that cannot be scoped is refused by the row check
        // in `cutForRow`, which runs before anything is cut.
        const rec = this.assistantRef(who);
        const mineToRead = !rowAssistant || !rec || rowAssistant === String(rec.id).trim().toLowerCase();
        if (rec && mineToRead) taskRow = readQueueFile(this.queuePathOf(rec)).tasks.find((t) => Number(t.id) === linkedId) || null;
      } catch {
        /* a queue that cannot be read states nothing, the same as a row that says nothing */
      }
    }
    // THE KIND IS STATED ON THE LINE, NOT DERIVED (reader decision 2026-12-01, item 7). Every SPAWN that CUTS a tree
    // carries `KIND research|implementation|turnover`, and a cutting line without one is refused BY NAME here - before
    // anything is cut - with the three words as the remedies. `planCut` no longer guesses, so a spec that reached it
    // without a word would refuse a beat later with the same sentence; refusing here is what gives the card a row and
    // a line to name. A line that starts in a tree that ALREADY STANDS (`SPAWN IN`) may state the word, and then it is
    // checked against the tree's own record; it cannot change that tree's kind, so the word is not required there.
    const saidKind = String(spec.kind ?? "").trim();
    const statedKind = kindFromAnswer(saidKind);
    if (!spec.existing && !saidKind) {
      const refusal = kindMissingRefusal();
      return { refusal: { code: refusal.code, reason: refusal.message, remedy: refusal.remedy } };
    }
    if (saidKind && !statedKind) {
      const refusal = kindUnknownRefusal(saidKind);
      return { refusal: { code: refusal.code, reason: refusal.message, remedy: refusal.remedy } };
    }
    // THE LINE GOVERNS THE ROW, AND A MISMATCH IS A REFUSAL IN THE ROW'S OWN NAME. A queue row may carry a kind (its
    // own intent, written when it was filed); when the line states another word, the line is what the cut obeys and
    // the row is refused by name so the reader sees the disagreement rather than a tree of the wrong kind. A row with
    // NO kind is advisory only: the line's word stands and nothing is compared.
    // A PROSE ROW DOES NOT GOVERN THE CUT (queue row 1201). Its id is a LINK the brief named, not the line's own claim:
    // a kind the row carries is the row's business, and refusing a cut because a brief mentioned a row filed under
    // another word would kill work the line did not ask the row about. A leading id and a `ROW` token still govern.
    const proseLink = spec.rowSource === "prose";
    if (!spec.existing) {
      const rowKind = kindFromAnswer(taskRow?.kind);
      if (!proseLink && taskRow && taskRow.kind && !rowKind) {
        return {
          refusal: {
            code: "kind-unknown",
            reason: `#${linkedId} carries \`kind: ${String(taskRow.kind).trim()}\`, which is not one of ${SPAWN_KINDS.join(", ")} - correct the row, or file the work under one that names a kind`,
            remedy: `make the row's kind one of ${SPAWN_KINDS.join(", ")}`,
          },
        };
      }
      if (!proseLink && rowKind && rowKind !== statedKind) {
        return {
          refusal: {
            code: "kind-mismatch",
            reason:
              `#${linkedId} is filed as a ${rowKind} tree, but the SPAWN says \`KIND ${statedKind}\` - the line governs, so the row is ` +
              `refused by name rather than cut as a tree the row does not describe. Change the line to \`KIND ${rowKind}\`, or ` +
              `re-file the row as ${statedKind}`,
            remedy: `change the line to \`KIND ${rowKind}\`, or re-file the row as ${statedKind}`,
          },
        };
      }
      spec.kind = statedKind;
    } else if (statedKind) {
      spec.kind = statedKind;
    }
    // THE PHRASE the tree is named with (row 796). A phrase the caller wrote (`SPAWN AS <phrase>`, or a route that
    // posted one) is checked HERE, once, so a card, a route and a harvest line answer one rule: a malformed phrase
    // refuses the spawn by name instead of cutting a tree in a name nobody can spell. With no phrase the FALLBACK is
    // the queue row's own title, folded to one camelCase token - the row says what the work is, and its title reads
    // like a card where a brief's first line reads like a template. The prompt's title remains the last fallback, at
    // the cut (lib/jobs.js makeWorktree), so a spec with no row and no phrase still cuts the tree it always did.
    const askedPhrase = String(spec.phrase ?? "").trim();
    if (askedPhrase) {
      const why = phraseRefusal(askedPhrase);
      // `plain` keeps the sentence startSpawn has always thrown for this one: no "refused, no tree cut:" prefix.
      if (why) return { refusal: { code: "phrase-refused", reason: `the tree's name is refused: ${why}`, remedy: why, plain: true } };
      spec.phrase = askedPhrase;
    } else {
      spec.phrase = null;
      // A SPAWN IN names a tree that already stands, so there is nothing to name: the fallback is only asked for a cut.
      if (linkedId && !spec.existing && taskRow) {
        const fallback = camelPhrase(taskRow.title ?? "");
        if (fallback) spec.phrase = fallback;
      }
    }
    // The row travels to the cut: the reuse key is the row's own recorded tree (`row.worktree`), and the cut must not
    // re-read a queue that may have moved between this line and the tree it is about to make.
    if (taskRow) spec.taskRow = taskRow;
    // THE RUN'S BUDGET (queue row 915), resolved ONCE, here, because this is the one point every way of starting a
    // worker passes through: the harvest's SPAWN line, a card the reader pressed, and the /api/assistant/spawn route.
    // Two doors can name a number. The SPAWN line's `BUDGET <seconds>` token governs when it states one - a brief
    // written for a long build must not be overruled by a row filed before the length was known. The queue row's own
    // `budget` is carried when the line names none. A line that names NONE and a row with no budget state nothing, so
    // `spec.budget` stays null and lib/jobs.js applies the panel's default exactly as it always did. A number that is
    // not positive is refused by name with the word quoted, never quietly replaced by the default.
    if (String(spec.budgetError || "").trim()) {
      const reason = String(spec.budgetError).trim();
      return {
        refusal: {
          code: "budget-not-positive",
          reason,
          remedy: "write `BUDGET <seconds>` with a positive whole number, or drop the token and the row's budget or the panel default applies",
        },
      };
    }
    const statedBudget = spec.budget;
    const lineBudget = budgetSeconds(statedBudget);
    if (statedBudget !== undefined && statedBudget !== null && statedBudget !== "" && lineBudget === null) {
      // Reached only by a spec that did not come through the grammar (a route or a card): the same refusal, worded the
      // same way, so every door answers with one sentence.
      const reason = budgetRefusal(statedBudget);
      return { refusal: { code: "budget-not-positive", reason, remedy: "write a whole number of seconds, or name none and the panel's default applies" } };
    }
    spec.budget = lineBudget ?? budgetSeconds(taskRow?.budget) ?? null;
    // The parent ref, when this spec names one (`SPAWN FROM <ref> <project>`): trimmed here, once, so a card that
    // stored a blank ref, a route that sent one with padding and a line the harvest read cannot describe three
    // different cuts. The spawner resolves it in the project's repo and refuses one that is not a ref there.
    spec.from = String(spec.from ?? "").trim() || null;
    return { refusal: null, taskId, rowTokenId, linkedId, taskRow };
  }

  // Runs it. The server owns what this means (probe the gateway, refuse an unborn HEAD, cut the tree,
  // start the run); this only records the outcome and closes the card.
  async startSpawn(spawn, { alertId = null, source = "reader", assistantId = null } = {}) {
    if (!this.spawner) throw new Error("this panel cannot start agents");
    const spec = { ...(spawn || {}) };
    if (!String(spec.prompt || "").trim()) throw new Error("a spawn needs a prompt");
    // Whose card this is: the assistant that proposed it, or — for a card with no stamp, and for every SPAWN the
    // panel starts without a card — Assistant #1. There is no whitelist to re-check: the SPAWN switch was the only
    // gate, and it was checked where the line was read.
    const who = String(spec.assistantId || assistantId || PRIMARY_ASSISTANT);
    // The stamp travels WITH the spec: the run carries it (`job.assistantId`), which is what the job store shows
    // and what `assistantIdForJob` reads for a tree nobody has handed anywhere. It is a copy of an id the card
    // already held, not a new claim.
    spec.assistantId = who;
    // THE EPHEMERAL FLAG (queue row 783): a run that should leave no session behind. Read off the SPAWN line's own
    // marker at the cut and carried as a strict boolean, so a card that was written from that line, a route that
    // posts the same spec and a caller that builds one all say the same thing. Absent is absent: no default is
    // invented, because a session deleted on a guess cannot be read again.
    spec.ephemeral = spec.ephemeral === true;
    // THE PROSE ROW (queue row 1201): a line that names no row in its grammar may still name ONE row in its brief, and
    // that row must learn about the run the line starts. Resolved BEFORE the gates, so every check below reads the same
    // id the link will use - and only when the row check would accept it: a mention is not a gate (see `proseRowFor`),
    // so a brief that names a finished row still cuts, with the orphan record saying why nothing was linked.
    let prose = null;
    if (!(Number(spec.taskId) > 0) && !(Number(spec.rowId) > 0) && !String(spec.rowSource || "").trim()) {
      prose = await this.proseRowFor(who, spec.prompt);
      if (prose.id) {
        spec.rowId = prose.id;
        spec.rowSource = "prose";
      }
    }
    // THE LINE'S OWN GATES, in one function shared with the dry run (`spawnSpecPrep`): the two rows, the KIND,
    // the row's KIND, the phrase and the budget. The dry run reports exactly what this throws, so a writer can
    // ask before it writes and get the cut's own sentence back. `prepared` also carries the ids and the row the
    // rest of this function reads.
    const prepared = this.spawnSpecPrep(spec, { who });
    if (prepared.refusal) {
      const r = prepared.refusal;
      // A LINE THE PANEL REFUSES IS A REFUSAL, NOT A FAILED CUT (queue row 1038). `spawnSpecPrep` refuses the line
      // BEFORE anything is cut - the two rows, the KIND, the ROW's kind, the phrase, the budget - and every one of
      // those refusals carries a code and the remedy. Thrown as a bare error it became `carry`'s generic
      // `spawn-failed`, and the command audit reads `spawn-failed` as a cut that failed, which is MISSING, not
      // refused (lib/assistant/command-audit.js `refusalFor`). Measured on one line: a row filed `research` and a
      // SPAWN that said `KIND implementation` were reported to the reader as "no job exists for the demo this line
      // cut", with an instruction to re-issue a line that refuses identically every time. So the refusal is written
      // where the board reads refusals - the `spawn-refused` journal line and the card that carries the reason and
      // the fix - exactly as the cut's own policy refusals below are (queue row 1101's `kind-tree`). `plain` is the
      // phrase refusal's own historical shape and keeps it: thrown without the prefix, and without a card.
      const refusedWhat = spawnWhatOf(spec, { taskId: spec.taskId, rowTokenId: spec.rowId });
      if (!r.plain) {
        this.journalAdd("spawn-refused", null, `${refusedWhat}: ${r.reason} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what: refusedWhat,
          target: spec.target || spec.project,
          taskId: Number(spec.taskId) > 0 ? Number(spec.taskId) : Number(spec.rowId) > 0 ? Number(spec.rowId) : null,
          reason: r.reason,
          remedy: r.remedy || "",
          code: r.code,
          line: spec.prompt,
          rawLine: spec.rawLine || "",
          turnId: spec?.turn?.id || null,
          who,
        });
      }
      const err = r.plain ? new Error(r.reason) : new Error(refusedLine(r.reason));
      // `journalled` is the promise that this refusal has ONE line: without it `carry` writes the same refusal a
      // second time as a generic `spawn-failed`, and a second line is a second answer to one question.
      throw Object.assign(err, { code: r.code, reason: r.reason, ...(r.remedy ? { remedy: r.remedy } : {}), ...(r.plain ? {} : { journalled: true }) });
    }
    const { taskId, rowTokenId, linkedId, taskRow } = prepared;
    // What this line is, in the terms the journal and the digest read: the form (SPAWN / SPAWN FROM / SPAWN IN), the
    // parent it names when it names one, the row it names when it names one, and the target. One string, so a refusal
    // written here and one written by the harvest cannot describe two different lines.
    const what = `${spec.existing ? "SPAWN IN" : "SPAWN"}${!spec.existing && spec.from ? ` FROM ${spec.from}` : ""}${taskId ? ` #${taskId}` : ""}${
      rowTokenId ? (spec.rowSource === "prose" ? ` row #${rowTokenId} in the brief` : ` ROW ${rowTokenId}`) : ""
    } ${clip(spec.target || spec.project || "(no target)", 80)}`;
    // THE GATE, asked once more, here, because this is the one point every way of starting a worker passes through:
    // the harvest's SPAWN line, a card the reader pressed, and the /api/assistant/spawn route that takes a spec from
    // a caller. A path outside the panel's attachments directory is never inherited, whatever named it - and the
    // block the child's input carries is BUILT HERE from the verified list, so a block that arrived on the spec
    // cannot smuggle a path past this line either.
    const claimed = [
      ...(Array.isArray(spec.attachments) ? spec.attachments : []),
      ...(Array.isArray(spec.attachmentDropped) ? spec.attachmentDropped : []),
    ];
    const gated = inheritAttachments(claimed, this.attachmentsDir);
    const inherited = gated.keep;
    const refused = gated.dropped;
    spec.attachments = inherited;
    spec.attachmentBlock = inheritanceBlock(inherited, refused, this.attachmentsDir);
    spec.attachmentNotes = refused.map((a) => `⇢ ${droppedAttachmentLine(a, this.attachmentsDir)}`);
    // THE CUT, AS ONE TRANSACTION (queue row 866). A SPAWN that names a row goes through `cutForRow`, which validates
    // the row and the lane, resolves the project, performs the cut (branch, worktree and job) and writes the row's
    // receipt - or refuses, leaving the receipt that says why and no branch or tree behind. A line with NO row has
    // nothing to receipt: it keeps the plain spawner call it always had, project resolution included.
    //
    // A `ROW <id>` line goes through the same function (the row check, the receipt and the ONE linking write are the
    // same ones) with `campaign: false`, so the cut files under no campaign key: `task <id>` is left to whichever
    // project already owns it.
    let laneAllowed = null;
    let deadRunIds = null;
    let job = null;
    if (linkedId) {
      const cut = await this.cutForRow(who, linkedId, spec, { what, campaign: Boolean(taskId), rowToken: Boolean(rowTokenId) });
      job = cut.job;
      laneAllowed = cut.laneAllowed || null;
      deadRunIds = cut.deadRunIds || null;
    } else {
      // A SPAWN line names a project ("agent-worktree-gui"), a path, or a directory inside one. The server's spawner
      // takes a registry *name* for a new worktree and a real directory for SPAWN IN; a bare name in `target` is not
      // a path, so leaving it there made an ordinary name fail as "unknown project" on the auto path while the same
      // line worked as a card (addSpawnAlert resolves it). Resolved here, once, for the line with no row to do it.
      if (!spec.existing && !spec.project) {
        const project = this.resolveProject(spec.target);
        if (!project) throw new Error(`unknown project: ${spec.target}`);
        spec.project = project.name;
      }
      if (spec.existing) {
        // `SPAWN IN <project>` is a directory too: the project's own path is the tree the reader meant.
        const project = this.resolveProject(spec.target);
        if (project && normPath(project.name) === normPath(spec.target)) spec.target = project.path;
      }
      // THE LANE AND THE CAPS ANSWER A KEYLESS LINE TOO (queue row 1051). `cutForRow` asked them for a row-carrying
      // line and this branch asked nothing, so an assistant at its cap was refused `SPAWN ROW <id>` and accepted the
      // same cut written keyless - which is also how an assistant came to hold more live trees than the cap. One
      // method, the dry run's and this one's, so the two answers cannot differ.
      const obstacle = await this.cutObstacleCheck(spec);
      if (obstacle && obstacle.allowed !== true) {
        const reason = sentenceOf(obstacle);
        this.journalAdd("spawn-refused", null, `${what}: ${reason} - nothing was cut`);
        await this.raiseSpawnRefusalCard({
          what,
          target: spec.target || spec.project,
          taskId,
          reason: obstacle.reason,
          remedy: obstacle.remedy,
          code: obstacle.code,
          line: spec.prompt,
          rawLine: spec.rawLine || "",
          turnId: spec?.turn?.id || null,
          who,
        });
        throw Object.assign(new Error(reason), { code: "spawn-lane", journalled: true, reason, remedy: obstacle.remedy });
      }
      try {
        job = await this.spawner(spec);
      } catch (e) {
        // A CUT THAT THREW AFTER IT MADE ITS TREE IS ROLLED BACK HERE, BEFORE ANYTHING IS SAID (queue row 1799). The
        // spawner's error carries the tree it made (`e.cutTree`, attached where the cut was made); leaving it standing
        // is the tree-with-no-job this row is about, and a journal line that says "nothing was cut" beside a standing
        // tree would be the lie in the other direction. `rollbackCut` refuses any path that is not a `.worktrees/` tree
        // of the project, so this can never remove somebody else's work.
        let tail = "nothing was cut";
        if (e && typeof e === "object" && e.cutTree && !isPolicyCutRefusal(e)) {
          const rolled = await this.rollbackCutFor(spec, {}, { tree: e.cutTree, branch: e.cutBranch });
          tail = rolled.ok
            ? "the branch and tree the cut made were rolled back"
            : `the cut could not be fully rolled back: ${rolled.refused || "git did not confirm the removals"}`;
          e.rolledBack = rolled.ok === true;
          if (e instanceof Error) e.message = `${e.message}; ${tail}`;
        }
        // The spawner's own refusal at the cut, in four shapes: the tree already holds a live run, the tree is
        // not FIT for a new worker (dirty, or a base main has left far behind), the REUSE rule refused because
        // the ROW or the PHRASE names a tree that cannot take this worker (lib/spawn-reuse.js), and a POLICY refusal
        // the spawner answered before it made a job (the cut's own plan, a missing ref - lib/cut-refusal.js
        // `isPolicyCutRefusal`). Each names the obstacle and the fix, is written to the journal before it is
        // rethrown - so the assistant reads its own duplicate on the next wake instead of inferring it from a board
        // that did not move - and raises a CARD, because a refusal the reader never sees is the silent failure queue
        // row 419 is about. `journalled` keeps `carry` from writing the same refusal a second time as a generic
        // `spawn-failed`.
        if (e?.code === "tree_busy" || e?.code === "tree_unfit" || e?.check === CHECK_REUSE || isPolicyCutRefusal(e)) {
          this.journalAdd("spawn-refused", e.holder?.thread || null, `${what}: ${e.message} - ${tail}`);
          await this.raiseSpawnRefusalCard({
            what,
            target: spec.target || spec.project,
            taskId,
            reason: e.reason || e.message,
            remedy: e.remedy || "",
            code: e.reasonCode || e.code,
            line: spec.prompt,
            rawLine: spec.rawLine || "",
            thread: e.holder?.thread || null,
            turnId: spec?.turn?.id || null,
            who,
          });
          e.journalled = true;
        }
        throw e;
      }
    }
    // THE CUT ASKED (lib/turnover-ask.js): the project's turnover policy put the feature's new branch on the permission
    // card. Nothing was cut and no run exists, so this is not a failed spawn: the ROW parks on the record, naming it and
    // the card, and the answer resumes the same row - allow cuts the container and the child and starts the worker, a
    // deny or an expiry returns the row to queued with the reason. Before this, the ask threw out of `create`, the row
    // was linked to a FAILED run and requeued reading "the run ended failed with no final message" while the card it
    // named had nothing left to resume.
    if (job?.asked) {
      const asked = job.turnover && typeof job.turnover === "object" ? job.turnover : {};
      const card = String(asked.requestId || "").trim();
      const parked = linkedId ? this.parkSpawnForPermission(who, linkedId, asked, { project: spec.project || null }) : null;
      const held = card ? `waiting on permission ${card} (${clip(asked.title || "a new turnover branch", 90)})` : "waiting on a turnover branch answer that could not be raised on a card";
      this.journalAdd(
        "spawn-parked",
        null,
        `${what}: ${held}${linkedId ? ` - #${linkedId} is ${parked ? "parked on that card" : "NOT parked: it is not in this queue"}` : " - no queue row named, so nothing was parked"}`,
      );
      const a = alertId ? this.alerts.find((x) => x.id === alertId) : null;
      if (a) {
        a.detail = `${a.detail || ""}${a.detail ? " · " : ""}${held}`;
        a.evidence = [...(a.evidence || []), { label: "held on", value: card || "the turnover question" }];
      }
      this.persist();
      this.emit();
      return { asked: true, id: null, jobId: job.jobId || null, taskId: taskId || null, status: "parked", turnover: asked, parked: parked?.task || null };
    }
    // A SPAWNER THAT REFUSED THE CUT IS NOT A SPAWN (queue row 1051). lib/jobs.js turns a refused makeWorktree into a
    // FAILED summary (`status: failed`, no `runId`) rather than a throw, and the keyless branch had no equivalent of
    // `cutForRow`'s step 7 - so the line reached the `spawned` journal line below and its author was told a tree was
    // cut that was refused by planCut, campaign, turnover or ref resolution. It is refused BY NAME here, with the
    // refusal's own sentence and remedy, and throws before anything is claimed, closed or journalled as a spawn.
    if (job?.id && !job.runId && (job.status === "failed" || job.status === "cancelled")) {
      const refusedBeforeCut = job.errorKind === ERROR_KIND_REFUSED;
      const reason = String(job.error || job.errorReason || `the run ended ${job.status} before it started`);
      // A KEYLESS LINE'S CUT IS ROLLED BACK TOO (queue row 1799). `cutForRow` does this for a row-carrying line (its
      // step 7); this branch had no equivalent, so a tree whose job could not be created stood with nothing to run in
      // it, and a leftover tree is indistinguishable from work quietly in progress. The tree is the one the cut made
      // (the summary's own `worktreePath`, or the one a cut that threw after the add carries), never a tree somebody
      // else holds: `rollbackCut` refuses anything that is not a `.worktrees/` tree of that project.
      const madeTree = String(job.worktreePath || "").trim();
      const rolled = refusedBeforeCut || !madeTree ? { ok: true, nothing: true } : await this.rollbackCutFor(spec, job);
      const tail = refusedBeforeCut
        ? "nothing was cut, so there was nothing to roll back"
        : !madeTree
          ? "no tree was made"
          : rolled.ok
            ? "the branch and tree the cut made were rolled back"
            : `the cut could not be fully rolled back: ${rolled.refused || "git did not confirm the removals"}`;
      this.journalAdd("spawn-refused", null, `${what}: ${reason} - ${tail}`);
      await this.raiseSpawnRefusalCard({
        what,
        target: spec.target || spec.project,
        taskId,
        reason: `${reason}; ${tail}`,
        remedy: job.errorRemedy || "",
        code: job.errorCode || "spawn-refused",
        line: spec.prompt,
        rawLine: spec.rawLine || "",
        turnId: spec?.turn?.id || null,
        who,
      });
      throw Object.assign(new Error(`${reason}; ${tail}`), {
        code: "spawn-refused",
        journalled: true,
        reason: job.errorReason || reason,
        remedy: job.errorRemedy || "",
        rolledBack: rolled.ok === true,
        ...(refusedBeforeCut ? { refusedBeforeCut: true } : {}),
      });
    }
    // A spawner that resolves with no run started nothing: no tree was cut, no row was linked and there is no watch
    // to add. Returning here leaves the SPAWN line unaccounted, which is exactly what the command audit and the spawn
    // watchdog exist to name. A row-carrying cut never reaches this line - `cutForRow` has already written the
    // refusal on its row and thrown - so this is the line with no row behind it, unchanged.
    if (!job?.id) return null;
    // A RUN WITH NO ROW IS AN ORPHAN, AND IT IS RECORDED (queue row 1201). A keyless cut is a legitimate line, so it is
    // not refused - but a run that serves no row must not vanish either: the journal names the tree, the thread, the
    // run and every row the brief mentioned, so the row it may have served can be reconciled without a hand edit. A
    // linked row never reaches this branch; its own attempt record is the answer.
    if (!linkedId) {
      const orphan = orphanCut({ job, ids: prose ? prose.ids : [], why: prose && prose.ids.length ? prose.why : "the line named no row" });
      this.journalAdd("spawn-orphan", job?.thread || null, `${what}: ${orphanCutLine(orphan)}`);
    }
    // The same row or tree now has a run, so the refusal card that named the obstacle is settled. A card left open
    // after the fix reads as a refusal that is still true, which is the kind of red the reader learns to ignore.
    this.closeSpawnRefusalCard({ taskId: linkedId, target: spec.target || spec.project });
    // The disruption re-issue leaves its own line: which run the runs API called dead, and that the new agent went
    // into the SAME tree with a brief that names the work already there. The next turn reads this journal, and the
    // card's `reuse` record is the same fact for the page.
    if (deadRunIds?.size) {
      this.journalAdd(
        "spawn-reissue",
        job?.thread || null,
        `${what}: ${[...deadRunIds].join(", ")} resolved DEAD through the runs API, so the new agent went into the SAME tree - its brief says work already exists there and must be read before anything is overwritten`,
      );
    }
    // The overlap a person allowed, recorded at the cut with the run it was allowed for. The pre-flight said it before
    // the line and the digest says it on the row; this is the third reader - the assistant's own journal - so the
    // decision is in the record the next turn reads even after the row has moved on.
    if (laneAllowed) this.journalAdd("spawn-overlap", job?.thread || null, `${what}: ${sentenceOf(laneAllowed)}`);
    // The files this worker was handed go on ITS OWN record, through the one attachment writer the store has — the
    // same call a steer makes, so the child's card draws the same chips the reader's turn does and a restart keeps
    // them. The input already names them (the spawner put `attachmentBlock` in the run's request); this is the
    // record, and it is written here rather than in the spawner so an injected spawner cannot skip it.
    if (inherited.length && job?.id && typeof this.jobs?.addAttachments === "function") {
      this.jobs.addAttachments(job.id, inherited);
    }
    // The tree this run just got is THIS assistant's: a worker #2 started in a tree nobody had moved is the whole of
    // "Assistant #2 owns its own run", and writing the owner here is what makes the row's owner cell and the wake
    // routing agree without the reader pressing anything.
    this.claimTreeFor(job, who);
    // A name that had to be resolved to a real tree is said ON THE CARD, not only in the journal: the reader
    // judged this card, so which tree it actually started in is this card's answer. The server found it
    // (lib/spawn-target.js) and left it on the run's origin.
    const fit = job?.origin?.resolvedPath ? job.origin : null;
    const a = alertId ? this.alerts.find((x) => x.id === alertId) : null;
    // The reader pressed Start: whatever the watchdog was going to say about this card, it has an answer now.
    if (a) this.disarmSpawnWatch(a.id);
    if (a) {
      a.status = "done";
      a.closedAt = nowIso();
      a.startedJob = job?.id || null;
      a.thread = job?.thread || null;
      if (fit) {
        a.detail = `${a.detail || ""}${a.detail ? " · " : ""}${fit.resolvedFrom} no longer exists — started in ${fit.resolvedPath} (matched ${fit.resolvedHow})`;
        a.evidence = [...(a.evidence || []), { label: "resolved to", value: fit.resolvedPath }];
      }
    }
    // A worker it started is a thing it is now watching: the watch is what turns "spawned" into "and here is
    // how it ended", instead of the thread disappearing into a row somewhere on the board. The watch is stamped with
    // the assistant whose turn spawned it (`who`), so it appears in THAT assistant's list and nobody else's.
    if (job?.thread && !this.watches.some((w) => w.thread === job.thread && w.state !== "done")) {
      this.addWatch({ thread: job.thread, title: `spawned: ${clip(spec.prompt, 90)}`, assistantId: who }, "assistant");
    }
    this.journalAdd("spawned", job?.thread || null, `${spec.existing ? `in ${fit?.resolvedPath || spec.target}` : `new worktree in ${spec.project || spec.target}${spec.from ? ` from ${spec.from}` : ""}`}: ${clip(spec.prompt, 160)} (${source})${Number(spec.lineLength) > 0 ? ` (line ${Number(spec.lineLength)} chars)` : ""}`);
    // What the worker was handed, and what it was not. Both are journal lines rather than a note on the card alone:
    // the assistant reads this journal on its next wake, and a file it meant to pass on that never arrived is
    // exactly the kind of thing it has to be able to find out without asking the reader.
    if (inherited.length) {
      this.journalAdd(
        "attachments",
        job?.thread || null,
        `inherited ${inherited.length} attachment${inherited.length === 1 ? "" : "s"} from the turn: ${inherited.map((a) => a.name).join(", ")}`,
      );
    }
    for (const a of Array.isArray(spec.attachmentNotes) ? spec.attachmentNotes : []) {
      this.journalAdd("attachment-dropped", job?.thread || null, String(a).replace(/^⇢\s*/, ""));
    }
    this.persist();
    this.emit();
    return job;
  }

  // ---- the spawn watchdog ----------------------------------------------------------------------
  //
  // A spawn card is the one thing this panel creates that changes nothing else: a SPAWN line at `ask` produces
  // an alert and stops. No job, no thread, no row, no git command. Every other view of the board is honest
  // about that — there is simply nothing to show — so a card nobody pressed used to sit in the alerts list for
  // as long as the reader did not look, and the assistant found out only when it was asked.
  //
  // The watchdog is one timer per card, plus the same question asked on every sentry pass, because a setTimeout
  // does not survive a restart. When the deadline passes it looks for a run that belongs to the card and there
  // are only two answers: one exists, so the card is closed against it without a word; or none does, and the
  // card is named out loud, counted on its own badge and written to the journal the assistant reads.

  // The path this card is about, in words the reader can act on. A new-worktree card has no tree yet, so it
  // names the tree that would be cut; a SPAWN IN names the directory (or the branch, when that is what the
  // assistant wrote).
  spawnTreePath(spawn = {}) {
    const raw = String(spawn.target || "").trim();
    const project = this.resolveProject(raw);
    if (!spawn.existing) {
      const root = project ? String(project.path).replace(/\\/g, "/") : raw || "(unknown project)";
      return `${root}/.worktrees/<the tree this card creates>`;
    }
    if (project && normPath(project.name) === normPath(raw)) return String(project.path).replace(/\\/g, "/");
    return raw || "(no directory)";
  }

  // Is there a run for this card? A card that was never started has no job and no thread, so the job store is
  // the only place that can say otherwise. Three links are evidence, in order of how much they prove: the run
  // the panel recorded on the card, the thread the card (or the SPAWN IN line) names, and a run standing in the
  // tree the card is about. Anything else is somebody else's work — a job in the project's own checkout is NOT
  // this card's run, which is the false positive that would make the whole watchdog worthless.
  jobForSpawn(spawn = {}, alert = null) {
    const list = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
    if (!Array.isArray(list) || !list.length) return null;
    // "running or already finished": a cancelled or refused run is not a worker that exists.
    const standing = (j) => Boolean(j) && !/cancel/i.test(String(j.status || ""));
    const tracked = alert?.startedJob ? list.find((j) => j.id === alert.startedJob) : null;
    if (standing(tracked)) return tracked;
    const thread = String(alert?.thread || spawn.thread || "").trim();
    if (thread) {
      const byThread = list.find((j) => j.thread === thread);
      if (standing(byThread)) return byThread;
    }
    const tail = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() || "";
    const want = new Set([spawn.target, spawn.cwd].filter(Boolean).map(normPath));
    const treesOf = (j) => [j.cwd, j.ownerPath, j.worktreePath].filter(Boolean).map(normPath);
    const project = this.resolveProject(spawn.target);
    const root = project ? normPath(project.path) : null;
    const prompt = String(spawn.prompt || "").replace(/\s+/g, " ").trim();
    return (
      list.find((j) => {
        if (!standing(j)) return false;
        const trees = treesOf(j);
        // The tree the card names — by full path, by directory name, or by the branch a SPAWN IN may write
        // instead of a path (lib/spawn-target.js resolves all three; so does this).
        if (trees.some((p) => want.has(p))) return true;
        if (spawn.existing) {
          if (j.branch && String(j.branch) === String(spawn.target || "")) return true;
          return trees.some((p) => tail(p) === normPath(spawn.target));
        }
        // A card that would cut a tree has no tree yet. The run that belongs to it is the same ask, running
        // somewhere under that project's `.worktrees/` — the project's own checkout excluded, because every
        // other worker in that project names it too.
        if (!root || !prompt) return false;
        if (String(j.prompt || "").replace(/\s+/g, " ").trim() !== prompt) return false;
        return trees.some((p) => p.startsWith(`${root}/.worktrees/`));
      }) || null
    );
  }

  // What the page's own spawn badge reads: how many cards are waiting on the reader, how many of those the
  // watchdog has already named, and when the soonest one is due.
  //
  // `byAssistant` is the same three numbers per owner, resolved through `alertOwnerOf`, because the strip and the
  // badge can be narrowed to one assistant: a panel-wide total would put #2's cards back on #1's strip the moment
  // the page had no rows of its own to count.
  spawnCardState() {
    const open = this.alerts.filter((a) => a.status === "open" && a.spawn);
    const due = open.map((a) => Date.parse(a.spawnWatch?.dueAt || "") || 0).filter(Boolean).sort((a, b) => a - b);
    const byAssistant = {};
    for (const a of open) {
      const id = this.alertOwnerOf(a);
      const row = (byAssistant[id] ||= { open: 0, unstarted: 0, nextDueAt: null });
      row.open += 1;
      if (a.stuck) row.unstarted += 1;
      const dueAt = Date.parse(a.spawnWatch?.dueAt || "") || 0;
      if (dueAt && (!row.nextDueAt || dueAt < row.nextDueAt)) row.nextDueAt = dueAt;
    }
    return {
      open: open.length,
      unstarted: open.filter((a) => a.stuck).length,
      nextDueAt: due.length ? due[0] : null,
      autoStart: Boolean(this.settings.spawnAutoStart),
      byAssistant,
    };
  }

  armSpawnWatch(alert) {
    if (!alert?.id || !alert.spawn || alert.status !== "open") return null;
    // The deadline is recorded ON the card as well as in a timer: a restart clears every setTimeout, and a card
    // that was seconds from being reported would otherwise go quiet for good.
    const armedAt = alert.spawnWatch?.armedAt || nowIso();
    const from = Date.parse(armedAt) || Date.now();
    alert.spawnWatch = {
      ...(alert.spawnWatch || {}),
      armedAt: new Date(from).toISOString(),
      dueAt: new Date(from + this.spawnWatchMs).toISOString(),
      reportedAt: alert.spawnWatch?.reportedAt || null,
      autoTriedAt: alert.spawnWatch?.autoTriedAt || null,
    };
    this.armSpawnTimer(alert);
    this.persist();
    return alert.spawnWatch;
  }

  armSpawnTimer(alert) {
    const id = alert?.id;
    const dueAt = Date.parse(alert?.spawnWatch?.dueAt || "");
    if (!id || !Number.isFinite(dueAt)) return;
    this.disarmSpawnWatch(id);
    const timer = setTimeout(() => {
      this.spawnTimers.delete(id);
      try {
        this.expireSpawnWatch(id);
      } catch (err) {
        this.onLog(`assistant: spawn watchdog failed: ${String((err && err.message) || err)}`);
      }
    }, Math.max(0, dueAt - Date.now()));
    timer.unref?.();
    this.spawnTimers.set(id, timer);
  }

  disarmSpawnWatch(id) {
    const timer = this.spawnTimers.get(id);
    if (timer) clearTimeout(timer);
    this.spawnTimers.delete(id);
  }

  // Re-arm every open card from its own record. Called on boot and by `checkSpawnWatches` when a timer has been
  // lost some other way; it decides nothing, so it is safe at any moment.
  rearmSpawnWatches() {
    for (const alert of this.alerts) {
      if (alert.status !== "open" || !alert.spawn) continue;
      if (!alert.spawnWatch?.dueAt || alert.spawnWatch.reportedAt) continue;
      if (this.spawnTimers.has(alert.id)) continue;
      this.armSpawnTimer(alert);
    }
  }

  // The clock, asked the same question every sentry pass: a deadline kept only in a setTimeout is a deadline a
  // restart can lose. Cheap — a field read per open spawn card.
  checkSpawnWatches(now = Date.now()) {
    for (const alert of this.alerts) {
      if (alert.status !== "open" || !alert.spawn) {
        if (this.spawnTimers.has(alert.id)) this.disarmSpawnWatch(alert.id);
        continue;
      }
      if (!alert.spawnWatch?.dueAt || alert.spawnWatch.reportedAt) continue;
      const dueAt = Date.parse(alert.spawnWatch.dueAt) || 0;
      if (!dueAt) continue;
      if (dueAt <= now) this.expireSpawnWatch(alert.id);
      else if (!this.spawnTimers.has(alert.id)) this.armSpawnTimer(alert);
    }
  }

  // The deadline has passed. Two answers, and only one of them needs the reader.
  expireSpawnWatch(id) {
    const alert = this.alerts.find((a) => a.id === id);
    this.disarmSpawnWatch(id);
    // A card the reader dismissed or started is not a pending spawn; one already reported is not news; and a
    // card the reader cancelled must never be revived by this.
    if (!alert || alert.status !== "open" || !alert.spawn) return null;
    if (!alert.spawnWatch?.dueAt || alert.spawnWatch.reportedAt) return null;
    const job = this.jobForSpawn(alert.spawn, alert);
    if (job) return this.markSpawnStarted(alert, job);
    // The switch says "start the pending spawn", not "keep trying": the attempt is recorded BEFORE it is made,
    // so a throw, a refusal or a gateway that is down cannot become a second press on the next pass.
    if (this.settings.spawnAutoStart && !alert.spawnWatch.autoTriedAt) {
      alert.spawnWatch = { ...alert.spawnWatch, autoTriedAt: nowIso() };
      this.persist();
      return this.autoStartSpawn(alert);
    }
    return this.reportSpawnUnstarted(alert);
  }

  // One attempt, through the SAME path the Start button takes, so it cannot skip the gateway probe, the
  // unborn-HEAD refusal, or the card's own bookkeeping. A refusal is a journal line and a loud card, never a
  // second try.
  autoStartSpawn(alert) {
    const waited = minutes((Date.parse(alert.spawnWatch.dueAt) || Date.now()) - (Date.parse(alert.spawnWatch.armedAt) || Date.now()));
    this.journalAdd("spawn-auto", null, `${alert.title} — no run after ${waited}, so auto-start is starting it once`);
    this.emit();
    return Promise.resolve()
      .then(() => this.startSpawn({ ...alert.spawn }, { alertId: alert.id, source: "auto-start" }))
      .catch((err) => {
        this.journalAdd("spawn-failed", null, `auto-start refused for ${alert.title} — ${reasonOf(err)}: nothing was started`);
        this.reportSpawnUnstarted(alert, { autoFailed: reasonOf(err) });
        return null;
      });
  }

  // The card has no run and its deadline has passed: say so where the reader is looking, count it on the spawn
  // badge, and write the line the assistant reads. Once per card — `reportedAt` is what keeps the second pass,
  // or the second process, silent.
  reportSpawnUnstarted(alert, { autoFailed = "" } = {}) {
    if (!alert || alert.spawnWatch?.reportedAt) return alert;
    const ageMs = Math.max(0, Date.now() - (Date.parse(alert.at) || Date.now()));
    const tree = this.spawnTreePath(alert.spawn);
    const age = minutes(ageMs);
    alert.spawnWatch = { ...(alert.spawnWatch || {}), reportedAt: nowIso() };
    alert.stuck = true;
    alert.stuckAt = alert.spawnWatch.reportedAt;
    alert.severity = "bad";
    alert.detail = `${alert.detail || ""}${alert.detail ? " · " : ""}NEVER STARTED — the card is ${age} old and there is no run in ${tree}${autoFailed ? ` (auto-start refused: ${clip(autoFailed, 120)})` : ""}`;
    alert.evidence = [...(alert.evidence || []), { label: "card age", value: age }, { label: "tree", value: tree }, { label: "run", value: "none" }];
    this.journalAdd("spawn-unstarted", alert.thread, `${alert.title} — no run ${age} after the card appeared, in ${tree}: ${clip(alert.spawn?.prompt, 120)}`);
    this.persist();
    this.emit();
    return alert;
  }

  // A run exists after all: the card is closed against it the way a press on its own button would have closed
  // it, and the reader is told nothing. A worker that exists is not news, and a warning about one that was
  // never actually missing is the kind of noise that teaches a reader to ignore the badge.
  markSpawnStarted(alert, job) {
    this.disarmSpawnWatch(alert.id);
    alert.status = "done";
    alert.closedAt = nowIso();
    alert.startedJob = job.id || alert.startedJob || null;
    alert.thread = job.thread || alert.thread || null;
    alert.spawnWatch = { ...(alert.spawnWatch || {}), settledAt: alert.closedAt, settledBy: "watchdog" };
    this.journalAdd("spawn-started", alert.thread, `${alert.title} — a run already exists (${job.id || job.thread || "no id"}), so the card was closed without a word`);
    this.persist();
    this.emit();
    return job;
  }

  // ---- aggressive mode -------------------------------------------------------------------------

  // The profile as it is written: the knobs from AGGRESSIVE plus every rule at the top rung. Built here so the
  // page can show what the mode holds without carrying a second copy of the table.
  aggressiveProfile() {
    return { ...AGGRESSIVE, rules: Object.fromEntries(AGGRESSIVE_RULE_IDS.map((id) => [id, AGGRESSIVE_RULE_LEVEL])) };
  }

  // What the page needs to draw the toggle and grey the controls the mode holds. Not the saved values: those
  // are the reader's, they stay in the store, and the page only needs to know how many will come back.
  aggressiveState() {
    const saved = this.aggressive.saved || { settings: {}, rules: {} };
    let present = 0;
    let absent = 0;
    for (const key of AGGRESSIVE_KEYS) {
      if (saved.settings[key] && saved.settings[key].present) present += 1;
      else absent += 1;
    }
    for (const id of AGGRESSIVE_RULE_IDS) {
      if (saved.rules[id] && saved.rules[id].present) present += 1;
      else absent += 1;
    }
    return {
      on: Boolean(this.aggressive.on),
      at: this.aggressive.at || null,
      holds: { settings: AGGRESSIVE_KEYS.slice(), rules: AGGRESSIVE_RULE_IDS.slice() },
      profile: this.aggressiveProfile(),
      // How many of the reader's own values a switch-off brings back, and how many absent keys it deletes
      // again. Deliberately NOT called `saved`: the record itself (with the values) lives in the store, and one
      // name for two different things is how a caller ends up reading counts as if they were settings.
      restore: { present, absent, total: present + absent },
      incomplete: Boolean(this.aggressive.incomplete),
    };
  }

  // What goes to disk. `{ on: false }` and nothing else is the honest empty state: there is nothing to restore.
  aggressiveSnapshot() {
    const a = this.aggressive;
    if (!a || !a.on) return { on: false };
    return { on: true, at: a.at || nowIso(), saved: a.saved || { settings: {}, rules: {} } };
  }

  // Write the profile over the live settings. NO recording: that belongs to setAggressive and only to the press
  // that turns the mode ON. Called again on load when the mode was on when the panel stopped, so a file whose
  // settings drifted still shows the aggressive values for the controls the mode holds.
  applyAggressiveProfile() {
    this.settings = {
      ...this.settings,
      ...pickSettings(AGGRESSIVE, this.settings),
      rules: { ...this.settings.rules, ...Object.fromEntries(AGGRESSIVE_RULE_IDS.map((id) => [id, AGGRESSIVE_RULE_LEVEL])) },
    };
    for (const key of AGGRESSIVE_KEYS) this.settingsExplicit.settings.add(key);
    for (const id of AGGRESSIVE_RULE_IDS) this.settingsExplicit.rules.add(id);
  }

  // Put back exactly what the record holds: the old value where there was one, and — where there was NOT — no
  // key at all, so the knob follows its default again instead of staying frozen at whatever the default was the
  // day the button was pressed. Anything the record does not cover is left alone. A restored value goes back
  // through the same validator as every other setting, so a hand-edited file cannot put an illegal one in place.
  restoreAggressive() {
    const rec = this.aggressive.saved || { settings: {}, rules: {} };
    const settings = { ...this.settings };
    const rules = { ...this.settings.rules };
    let restored = 0;
    let dropped = 0;
    for (const key of AGGRESSIVE_KEYS) {
      const r = rec.settings[key];
      const back = r && r.present ? pickSettings({ [key]: r.value }, this.baseSettings) : {};
      if (r && r.present && back[key] !== undefined) {
        settings[key] = back[key];
        this.settingsExplicit.settings.add(key);
        restored += 1;
      } else {
        settings[key] = this.baseSettings[key];
        this.settingsExplicit.settings.delete(key);
        dropped += 1;
      }
    }
    for (const id of AGGRESSIVE_RULE_IDS) {
      const r = rec.rules[id];
      const back = r && r.present ? pickRules({ [id]: r.value })[id] : undefined;
      if (back !== undefined) {
        rules[id] = back;
        this.settingsExplicit.rules.add(id);
        restored += 1;
      } else {
        rules[id] = this.baseSettings.rules[id];
        this.settingsExplicit.rules.delete(id);
        dropped += 1;
      }
    }
    this.settings = { ...settings, rules };
    this.aggressive = { on: false, at: null, saved: { settings: {}, rules: {} }, incomplete: false };
    return { restored, dropped };
  }

  // The aggressive-mode toggle. It returns what happened rather than a bare boolean, because both no-ops have to say
  // so: pressing ON twice must not re-record (that would capture the aggressive values as the reader's own),
  // and pressing OFF when the mode was never on has nothing to restore and must say that, not pretend.
  setAggressive(on = !this.aggressive.on) {
    const want = Boolean(on);
    const was = Boolean(this.aggressive.on);
    if (want === was) {
      const reason = want
        ? "aggressive mode is already on — its saved settings are still the ones from the first press"
        : "aggressive mode is not on — there is nothing to restore";
      this.journalAdd("aggressive", null, `no change: ${reason}`);
      return { changed: false, on: was, reason, aggressive: this.aggressiveState() };
    }
    const result = { changed: true, on: want };
    if (want) {
      // Record BEFORE writing: the record is the only thing that lets the next press put things back, and once
      // the profile is over the settings the old values are gone. A key the file never carried is recorded as
      // absent — with no value — so switch-off deletes it again rather than freezing today's default.
      const saved = { settings: {}, rules: {} };
      let absent = 0;
      for (const key of AGGRESSIVE_KEYS) {
        const present = this.settingsExplicit.settings.has(key);
        saved.settings[key] = present ? { present: true, value: this.settings[key] } : { present: false };
        if (!present) absent += 1;
      }
      for (const id of AGGRESSIVE_RULE_IDS) {
        const present = this.settingsExplicit.rules.has(id);
        saved.rules[id] = present ? { present: true, value: this.settings.rules[id] } : { present: false };
        if (!present) absent += 1;
      }
      this.aggressive = { on: true, at: nowIso(), saved, incomplete: false };
      this.applyAggressiveProfile();
      const total = AGGRESSIVE_KEYS.length + AGGRESSIVE_RULE_IDS.length;
      this.journalAdd(
        "aggressive",
        null,
        `on — ${AGGRESSIVE_KEYS.length} knobs and ${AGGRESSIVE_RULE_IDS.length} rules at their most aggressive values; ${total - absent} recorded with the value they held, ${absent} recorded as absent and deleted again on switch-off`,
      );
    } else {
      const { restored, dropped } = this.restoreAggressive();
      this.journalAdd("aggressive", null, `off — restored ${restored} settings to your own values, deleted ${dropped} that were absent before the mode went on`);
      result.restored = restored;
      result.dropped = dropped;
    }
    this.restartSentry();
    this.persist();
    this.emit();
    result.aggressive = this.aggressiveState();
    return result;
  }

  // The knobs and rules the profile is holding. `setSettings` refuses a write to one of these while the mode is
  // on (the page greys them out, but a POST, a script or a second tab must not quietly move one), and the page
  // reads the same lists to know exactly which controls to disable.
  aggressiveHolds() {
    if (!this.aggressive.on) return { settings: new Set(), rules: new Set() };
    return { settings: new Set(AGGRESSIVE_KEYS), rules: new Set(AGGRESSIVE_RULE_IDS) };
  }

  // Rebuild the sentry's interval: the cadence lives in the timer, so changing `seconds` — or switching the
  // sentry on — has to replace it. A sentry the settings leave switched off stays stopped.
  restartSentry() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.settings.enabled) this.start();
  }

  // ---- the reader's actions -----------------------------------------------------------------

  setSettings(patch = {}) {
    // While aggressive mode is on, the knobs and rules it holds are not the reader's to change. The page
    // disables them; this refuses the same write if it arrives anyway, and reports what it dropped so the
    // caller can say why a value did not move.
    const holds = this.aggressiveHolds();
    const accepted = {};
    const refused = [];
    for (const [k, v] of Object.entries(patch || {})) {
      if (k === "rules") continue;
      if (holds.settings.has(k)) refused.push(k);
      else accepted[k] = v;
    }
    const acceptedRules = {};
    for (const [k, v] of Object.entries((patch && patch.rules) || {})) {
      if (holds.rules.has(k)) refused.push(`rules.${k}`);
      else acceptedRules[k] = v;
    }
    const picked = pickSettings(accepted, this.settings);
    const pickedRules = pickRules(acceptedRules);
    this.settings = {
      ...this.settings,
      ...picked,
      rules: { ...this.settings.rules, ...pickedRules },
    };
    // A knob the reader sets by hand is theirs from now on: it has to be written back, or the next restart
    // would drop it and the change would look like it never happened.
    for (const key of Object.keys(picked)) this.settingsExplicit.settings.add(key);
    for (const id of Object.keys(pickedRules)) this.settingsExplicit.rules.add(id);
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.start();
    }
    // A working directory is only useful if it exists: create it the moment it is chosen, so the next turn
    // cannot be refused by the gateway for it, and say in the journal whether the fallback was needed.
    if (patch.cwd !== undefined) {
      const dir = this.ensureCwd();
      this.journalAdd("settings", null, `working dir ${dir}${this.cwdError ? ` (fallback: ${this.cwdError})` : ""}`);
    }
    this.journalAdd("settings", null, `autonomy ${this.settings.autonomy} · model ${this.settings.model || "(gateway default)"}`);
    if (refused.length) {
      this.journalAdd("settings", null, `refused ${refused.length} change${refused.length === 1 ? "" : "s"} — aggressive mode holds ${refused.join(", ")} (switch it off in its Settings tab to change them)`);
    }
    this.persist();
    this.emit();
    return this.settings;
  }

  // The two doors onto #1's list. The decisions — the 400-character text, the duplicate check, the assistant's
  // refinement of its OWN earlier rule, the oldest-assistant-rule trade at the cap — are ./assistant/rules.js's;
  // the journal, the charter entry, the persist and the emit are made there on this instance, so the text a
  // reader sees in the journal is unchanged. `assistantId` names WHOSE list: it defaults to #1, and the RULE:
  // harvest passes the turn's own assistant, so a second assistant's rule is not stored in #1's.
  addRule(text, by = "reader", assistantId = PRIMARY_ASSISTANT) {
    return addRuleToAssistant(this, text, by, assistantId);
  }

  removeRule(id) {
    return removeRuleFromAssistant(this, id);
  }

  addWatch({ thread, title, doneWhen = null, minutes = null, assistantId = null } = {}, by = "reader") {
    if (!thread) throw new Error("a watch needs a thread");
    const t = clip(title, 160);
    if (!t) throw new Error("a watch needs something to watch for");
    // WHOSE watch this is, stamped at creation from the turn (or the tab) that made it: an assistant's own turn
    // passes its id, and the reader's Watches tab passes the assistant it is showing. An id the roster does not
    // hold is dropped rather than written — the stamp is a claim about a real assistant, not a free field. Assistant
    // #1's records keep the shape every earlier build wrote (no stamp at all, resolved to #1 by `watchOwnerOf`), so
    // its list stays byte-identical and a legacy record and a new one read the same.
    const asked = String(assistantId || "").trim() || this.assistantIdForThread(thread);
    const owner = asked && this.assistants.some((a) => a.id === asked) ? asked : null;
    const watch = {
      id: randomUUID().slice(0, 8),
      thread,
      title: t,
      doneWhen: doneWhen ? clip(doneWhen, 200) : null,
      minutes: minutes ? Math.max(1, Math.min(24 * 60, Number(minutes))) : null,
      at: nowIso(),
      by,
      ...(owner && owner !== PRIMARY_ASSISTANT ? { assistantId: owner } : {}),
      state: "watching",
    };
    this.watches.push(watch);
    this.watches = this.watches.slice(-40);
    this.journalAdd("watch", thread, t);
    this.persist();
    this.emit();
    return watch;
  }

  removeWatch(id) {
    const before = this.watches.length;
    this.watches = this.watches.filter((w) => w.id !== id);
    if (this.watches.length !== before) this.persist();
    this.emit();
    return this.watches;
  }

  setNotes(text) {
    // The reader save, and it is REFUSED by the ONE length rule rather than trimmed or clipped: the caps are exactly
    // what a turn reads, so a longer pad - or one line over the per-note cap - is text nobody sees whole. The refusal
    // names the cap and the size it saw, which is the sentence the route (413) and the Pad tab both carry.
    const body = String(text || "");
    const rule = notesRuleFor(body);
    if (rule.refused) {
      throw Object.assign(new Error(rule.error), {
        code: rule.code,
        cap: rule.cap,
        size: rule.size,
        line: rule.line,
      });
    }
    this.notes = body;
    this.journalAdd("notes", null, `${this.notes.length} chars`);
    this.persist();
    this.emit();
    return this.notes;
  }

  /**
   * The Pad tab's save, for the assistant the reader is looking at. #1 goes through `setNotes` exactly as before;
   * an extra assistant's save writes its own notes.md and nothing else - assistant.json is not touched, so one
   * assistant's pad can never rewrite another's.
   *
   * WHOSE PAD IS THE SAME RULE THE CHARTER SAVE HAS (row 1209): the id is resolved EXACTLY, so an id the roster does
   * not hold is refused by name instead of becoming #1's pad, and a save that names nobody is refused once there is
   * more than one assistant to choose between. The two routes write the same kind of per-assistant file, so they
   * answer the same way about which one it is.
   */
  setNotesFor(id, text) {
    const wanted = String(id ?? "").trim();
    if (!wanted && this.assistants.length > 1) {
      const names = this.assistants.map((a) => `${a.id} (${a.name})`).join(", ");
      throw Object.assign(
        new Error(
          `no assistant named - this panel holds ${this.assistants.length} assistants, so a pad save must name whose notes it replaces: ${names}`,
        ),
        { code: "assistant-unspecified" },
      );
    }
    const rec = wanted ? this.assistants.find((a) => a.id === wanted) : this.assistantRecord(PRIMARY_ASSISTANT);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id} - no pad was written`), { code: "assistant-unknown" });
    if (rec.id === PRIMARY_ASSISTANT) {
      this.setNotes(text);
      return this.notesPayloadFor(rec.id);
    }
    const file = this.notesPathOf(rec);
    const out = writeNotesFile(file, text);
    if (out.refused) {
      // The refusal is the reader's own answer, BY NAME: the cap and the size it saw, with nothing written. It keeps
      // its code so the route answers 413 rather than a generic 400, and the Pad tab shows this sentence verbatim.
      throw Object.assign(new Error(out.error), { code: out.code, cap: out.limit, size: out.size, line: out.line });
    }
    if (out.error) {
      this.journalAdd("notes-failed", rec.threadId, `could not write ${file}: ${out.error}`);
      this.emit();
      throw new Error(out.error);
    }
    this.journalAdd("notes", rec.threadId, `${rec.name}'s pad saved (${out.chars} chars)`);
    this.emit();
    return this.notesPayloadFor(rec.id);
  }

  alertAction(id, action) {
    const a = this.alerts.find((x) => x.id === id);
    if (!a) throw new Error(`unknown alert: ${id}`);
    if (action === "dismiss") {
      a.status = "dismissed";
      a.closedAt = nowIso();
      // Cancelled is final: the spawn watchdog's timer is cleared here, and even if one were lost the card is
      // no longer `open`, so a dismissed card can never be auto-started later.
      this.disarmSpawnWatch(a.id);
      if (a.spawn) a.spawnWatch = { ...(a.spawnWatch || {}), cancelledAt: a.closedAt };
      this.journalAdd("dismissed", a.thread, a.title);
    } else if (action === "ask") {
      this.journalAdd("asked", a.thread, a.title);
      // Whose turn answers this: the assistant the alert was filed for, else the assistant that owns the run behind
      // it, else the alert's own thread. A hand-edited store that names nobody still lands on Assistant #1.
      const run = a.turnId ? this.jobs.get(a.turnId) : null;
      this.wake(`[${a.rule}] ${a.title}${a.detail ? ` — ${a.detail}` : ""}`, a.id, null, {
        assistantId: a.assistantId || this.assistantIdForJob(run) || null,
      });
    } else {
      throw new Error(`unknown action: ${action}`);
    }
    this.persist();
    this.emit();
    return a;
  }

  // The COMPLETE chip's press, on a card whose latest turn is `done`. One message, QUEUED for the assistant through the
  // same wake queue an alert handed over uses (`alertAction(id, "ask")` lands in the same `wake`) — never `say()`, which
  // starts a turn at once and would talk over a run already in flight — and never a message to the worker: a finished
  // agent is not resumed by this press. The answer says what the queue decided, because the chip shows the reader whether
  // the ask landed, and a refusal (a disabled assistant, the hourly budget) must reach the card as a refusal.
  askAboutComplete(id) {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`unknown card: ${id}`);
    const status = String(job.status || "");
    if (status !== "done") throw new Error(`that card's latest turn is ${status || "unknown"}, not done — there is nothing finished on it to check`);
    // The ledger is per ASSISTANT as well as per card: the turn that reads an ask is the turn of the assistant
    // the ask was routed to, and `observe` clears only that assistant's keys. A bare job id let any finished
    // assistant turn clear an ask it never read.
    const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
    const key = `${who}|${String(job.id || id)}`;
    const already = this.completeAsks.get(key);
    if (already) {
      // The same finished turn, asked twice, before the assistant has turned on the first ask: one thought, queued once.
      this.journalAdd("asked-complete", job.thread || null, `already queued at ${already} — nothing was queued twice`);
      this.persist();
      this.emit();
      return { ok: true, queued: false, duplicate: true, at: already, thread: job.thread || null };
    }
    const text = this.completeAskText(job);
    const wake = this.wake(text, null, "complete", { assistantId: who });
    if (!wake?.queued) {
      const reason = wake?.refused === "disabled"
        ? "the board assistant is switched off in Settings, so nothing was queued — switch it back on and press COMPLETE again"
        : `the assistant's wake budget is spent (${wake?.limit ?? this.settingsFor(who).maxWakesPerHour}/hour), so nothing was queued — raise it in Settings, or press COMPLETE again once the hour rolls over`;
      this.journalAdd("ask-refused", job.thread || null, reason);
      this.persist();
      this.emit();
      return { ok: true, queued: false, refused: wake?.refused || "refused", reason, thread: job.thread || null };
    }
    const at = nowIso();
    this.completeAsks.set(key, at);
    // Bounded like every other thing this module keeps: the map is cleared when that assistant's turn ends, so this
    // only trims a reader pressing COMPLETE across many cards without a turn in between.
    if (this.completeAsks.size > 40) this.completeAsks = new Map([...this.completeAsks].slice(-40));
    this.journalAdd("asked-complete", job.thread || null, clip(text, 220));
    this.persist();
    this.emit();
    return { ok: true, queued: true, duplicate: false, at, thread: job.thread || null, text };
  }

  // What the assistant is handed when the reader presses COMPLETE. It has to stand on its own: by the time the turn runs,
  // nothing else of that moment is on the board. The card, the tree, the branch, the run, the panel's own measurement of
  // what the turn left behind and where its report is — then the two things to answer, and who asked and how.
  completeAskText(job = {}) {
    const c = job.completion || {};
    const tree = job.tree || {};
    const measured = c.commits
      ? `the panel measured: left ${c.commits.count} commit${c.commits.count === 1 ? "" : "s"} not on ${c.commits.base || "the base"}${c.commits.subjects?.length ? ` — ${c.commits.subjects.slice(0, 3).join(" · ")}` : ""}`
      : c.treeNote
        ? `the panel measured: commits not measured (${c.treeNote})`
        : `the panel measured nothing about the tree this turn worked in`;
    const report = c.report?.path ? `its report: ${c.report.path}` : `no report file was found for this run`;
    const text = [
      `[complete] a finished card on the board says it is done, and the reader pressed its COMPLETE chip — this ask is that press, queued for you. Nothing was sent to the agent that finished.`,
      ``,
      `thread: ${job.thread || "not recorded"}`,
      `worktree: ${jobTreePath(job) || "not recorded"}`,
      `branch: ${job.branch || tree.branch || "not recorded"}`,
      `run: ${job.runId || "not recorded"}`,
      measured,
      report,
      ``,
      `Judge whether this really is complete — on the evidence, not on the agent having said "done": are those commits actually on main (or in a PR that will get there), what state is that PR in, and does the report say what it proved and what it admits it did not?`,
      `Then say what still has to happen for that worktree or project — the merge, the claim nobody proved, the work left in the tree — and who owns it.`,
    ].join("\n");
    // NOT `clip`: that collapses every run of whitespace, which folds this list into one line and loses the one field
    // per line the assistant reads it as. ASK_TEXT_CAP is a length guard only, so the paragraph breaks survive it.
    return text.length > ASK_TEXT_CAP ? text.slice(0, ASK_TEXT_CAP) : text;
  }

  // Answer a question the run is parked on (the `clarify` tool). This is not a reply: it settles the
  // prompt the gateway is holding, so the turn resumes instead of stacking another turn behind it.
  async answerParked(alertId, answer) {
    const a = this.alerts.find((x) => x.id === alertId);
    if (!a || !a.parked) throw new Error("that alert is not a parked question");
    // A multi-select answer is an array, exactly as the card sends it: the tool decodes the JSON, and
    // flattening it here would answer with one label where the reader ticked three.
    const text = Array.isArray(answer) ? answer.map((x) => String(x)).filter(Boolean) : String(answer ?? "").trim();
    if (Array.isArray(text) ? !text.length : !text) throw new Error("an answer is required");
    const shown = Array.isArray(text) ? text.join(" · ") : text;
    const r = await this.jobs.answerQuestion(a.turnId, text, a.requestId || undefined);
    if (!r.ok) throw new Error(r.error || "the gateway refused the answer");
    a.status = "answered";
    a.closedAt = nowIso();
    a.answer = clip(shown, 200);
    this.journalAdd("answered-question", a.thread, `“${clip(shown, 160)}”`);
    this.persist();
    this.emit();
    return r;
  }

  // ---- handing a card to its owner ------------------------------------------------------------------
  //
  // The reader's press on `Ask owner`. The RECORD is written by the job store (`jobs.askOwner`), because the card, the
  // sweep and the history all read one record; the WAKE is sent here, because the wake queue is the assistant's. The
  // wake is `exact` so the card's sentence ("Assistant #2 is deciding") can never be true of a wake that was walked
  // onto another assistant, and a refused wake puts the card back to `ready` with the reason instead of claiming a
  // wait that never started.
  async handClarifyToOwner(id, { requestId = null, by = "reader" } = {}) {
    const asked = this.jobs.askOwner(id, { requestId, by });
    if (!asked.ok) return asked;
    const job = this.jobs.get(String(id || ""));
    if (asked.already) return { ok: true, already: true, wake: "none", ownerAsk: asked.ownerAsk, job: asked.job };
    const ownerAsk = asked.ownerAsk;
    const untilWord = Number(ownerAsk.until) > 0 ? new Date(ownerAsk.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const sent = this.wake(asked.message, null, "question", { assistantId: ownerAsk.assistantId, exact: true });
    if (!sent || sent.queued !== true) {
      const why = `the wake to ${ownerAsk.name} was refused (${(sent && sent.refused) || "unknown"}), so the card was never handed on`;
      const back = this.jobs.returnOwnerAsk(id, { by: "panel", why });
      this.journalAdd("asked-owner-refused", job?.thread || null, why);
      this.emit();
      return { ok: false, code: (sent && sent.refused) || "wake_refused", error: why, ownerAsk: back.ownerAsk || null, job: back.job || null };
    }
    this.journalAdd(
      "asked-owner",
      job?.thread || null,
      `handed the clarify card to ${ownerAsk.name}, who decides before ${untilWord}; the reader can still answer`,
    );
    // The owner's own alert pane is where it reads its questions. The card's entry there says what the wake said, so
    // the two surfaces cannot disagree about who was asked.
    const alert = (this.alerts || []).find((a) => a && a.parked && a.status === "open" && String(a.turnId || "") === String(id));
    if (alert) {
      alert.title = `the user asked you to decide: ${clip(job?.question?.question || alert.title || "", 70)}`;
      alert.detail = `${ownerAsk.line} - you were asked to decide, and the card returns to the reader if you do not`;
      alert.askedOwner = ownerAsk.assistantId;
      this.persist();
    }
    this.emit();
    return { ok: true, ownerAsk, wake: sent.coalesced ? "coalesced" : "queued", job: asked.job };
  }

  // ---- where an ANSWERED clarify card's answer lands ------------------------------------------------
  //
  // The card's box, the assistant's own box and a standing rule all come through here, and the default is the
  // thread that ASKED: a parked question belongs to a turn that has already read the ticket, drafted the comment
  // and measured the tree, so the answer is a continuation of that work and that session already holds the
  // context it needs. Measured on this board: two turns for 597k tokens drafted a comment, and the follow-up ran
  // as a fresh session in the same tree for 393k input, re-deriving the one-line comment the asking thread still
  // had. lib/clarify-answer.js owns the choice; this method owns the three deliveries.
  //
  //   resume  the parked run takes the answer (same run, same thread) - the normal case, no new turn at all;
  //   reply   the asking run has ended, so the answer is a REPLY on its asking thread (same session, context
  //           intact) and the queue row naming that thread moves to the new run, which is what lets it settle;
  //   fresh   the caller said the answer changes gear: a NEW session in the same tree, which is the explicit
  //           path and never the default.
  async deliverClarifyAnswer(id, answer, { requestId = null, fresh = false, by = "reader", via = "" } = {}) {
    const key = String(id || "");
    const job =
      (typeof this.jobs.get === "function" ? this.jobs.get(key) : null) ||
      (typeof this.jobs.list === "function" ? (this.jobs.list() || []).find((x) => String(x.id) === key) : null) ||
      null;
    if (!job) return { ok: false, error: "unknown job" };
    const text = Array.isArray(answer) ? answer.map((x) => String(x)).filter(Boolean) : String(answer ?? "").trim();
    if (Array.isArray(text) ? !text.length : !text) return { ok: false, error: "an answer is required" };
    const shown = Array.isArray(text) ? text.join(" · ") : text;

    // The explicit gear-change path, taken BEFORE anything is posted: a fresh session is not a resume, and
    // handing the answer to a parked run first would spend the turn the caller just declined to continue.
    if (fresh === true) {
      const run = await this.startFreshFromAnswer(job, answerTurnText(job, shown));
      this.noteAnswerByReply(job, shown, by, via);
      this.journalAdd("answered-question", run.thread, `“${clip(shown, 160)}” - ${deliveryLine({ mode: "fresh", thread: run.thread })}`);
      this.emit();
      return {
        ok: true,
        mode: "fresh",
        why: answerDelivery({ fresh: true }).why,
        thread: run.thread,
        jobId: run.id,
        runId: run.runId || null,
        answer: shown,
        by,
      };
    }

    const resumed = await this.jobs.answerQuestion(job.id, answer, requestId, { by, via });
    const d = answerDelivery({ job, resumed });
    if (d.mode === "resume") return { ...resumed, mode: "resume", why: d.why, thread: job.thread };
    if (d.mode === "refuse") return { ...resumed, ok: false, mode: "refuse", why: d.why, thread: job.thread };

    // A LATE answer still opens a new turn, and that turn starts from what the asking run was doing instead of from
    // a bare question. The digest was captured on the card at ask time (lib/jobs.js, lib/clarify-answer.js) and
    // survives the turn on `questionDone`; the durable history row is the fallback for a job whose record no longer
    // carries it. Nothing is re-derived from the transcript, and nothing re-sends one.
    const cardKey = String(typeof this.jobs.clarifyKeyFor === "function" ? this.jobs.clarifyKeyFor(job) : "").trim();
    const entry = !job.question?.context && !job.questionDone?.context && cardKey ? this.jobs.clarifyHistory?.find(cardKey) : null;
    let resumeContext = job.question?.context || job.questionDone?.context || entry?.context || null;
    // The ending is normally written by the close. A card whose run ended between the paint and the press may not
    // have been closed yet, and the job still holds the last word here, so fill it rather than lose it.
    if (resumeContext && !resumeContext.ended && !isLive(job)) {
      resumeContext = { ...resumeContext, ended: resumeEndingFor(job, { why: job.questionDone?.why || "" }) };
    }

    // The reply is started by the ONE path a reply ever takes (answerThread): the busy-thread guard, the
    // released-tree refusal, the run that continues the thread's session, and the queue row's re-link all live
    // there, so an answer cannot reach a tree or a thread that a reader's own Send would be refused at.
    const reply = await this.answerThread(job.thread, lateAnswerTurnText(job, shown, resumeContext), { source: "clarify-answer" });
    this.noteAnswerByReply(job, shown, by, via, { jobId: reply.id, thread: reply.thread, at: new Date().toISOString(), text: shown });
    this.journalAdd("answered-question", job.thread, `“${clip(shown, 160)}” - ${deliveryLine({ mode: "reply", thread: job.thread })}`);
    this.emit();
    return {
      ok: true,
      mode: "reply",
      why: d.why,
      thread: reply.thread,
      jobId: reply.id,
      runId: reply.runId || null,
      answer: shown,
      by,
    };
  }

  // An answer delivered as a REPLY (or a fresh session) still answered the question. The card's own waiter is gone by
  // then, so nothing else writes it down, and the history would keep calling an answered question "closed unanswered"
  // - the exact defect the popup's collapse exists to stop. `via: "reply"` is what lets the row say the answer came in
  // a reply rather than from the card's own box, and `reply` is the TURN it landed on: the row opens that turn instead
  // of the popup pairing the card with whatever turn came next on the thread (which is how a queued message delivered
  // after a restart came to be drawn as a card's answer).
  //
  // THE KEY IS READ FROM THE SETTLED JOB, not from `job.question`. A job that has settled carries `questionDone` and
  // nothing else (`j.question` is nulled by `closeQuestion`/`noteAnswered`), and a reader pressing Answer on a card
  // whose run had ended reaches this method minutes later: reading `job.question.key` here found nothing, wrote
  // nothing, and left the row saying "closed unanswered" about the answer it had just delivered. `Jobs.clarifyKeyFor`
  // reads `questionDone.key` (written by the settle) and, for a record from an older build, the one unanswered
  // `clarify:<job id>:` row in the store.
  noteAnswerByReply(job = {}, answer = "", by = "reader", via = "", reply = null) {
    const store = this.jobs?.clarifyHistory;
    if (!store) return null;
    const key = String(typeof this.jobs.clarifyKeyFor === "function" ? this.jobs.clarifyKeyFor(job) : job?.question?.key || "").trim();
    if (!key) return null;
    const entry = typeof store.find === "function" ? store.find(key) : null;
    if (entry && entry.status === "answered") return entry;
    return store.answered(key, { answer, by: by || "reader", via: via || "reply", reply });
  }

  // A new session in the ASKING card's tree: the answer changed gear (another task, another tree, another repo)
  // or the asking thread's context is already large. `thread` is left out on purpose - `jobs.create` mints the
  // name from the prompt, which is what makes this a new session rather than a continuation - and the tree is
  // resolved by the same guard a reply uses, so a released tree is refused by name instead of started in.
  async startFreshFromAnswer(job = {}, prompt = "") {
    const tree = await replyTree(job);
    if (!tree.ok) {
      this.journalAdd(
        "answer-fresh-refused",
        job.thread,
        `a fresh session for the answer was refused: ${tree.refusal} - nothing was sent and no run was started`,
      );
      const err = new Error(`${tree.refusal} - nothing was sent and no run was started. A fresh session is not a new tree.`);
      err.code = "tree_released";
      throw err;
    }
    const dir = tree.dir;
    return this.jobs.create({
      prompt,
      existing: true,
      resumeDir: dir,
      cwd: dir,
      origin: { kind: "clarify-fresh", by: "reader" },
      model: this.jobs.modelFor(job.thread) ?? job.model ?? null,
      budget: job.budget ?? 1800,
      maxTurns: job.maxTurns ?? null,
      ownerPath: filedOwnerPath(job) || null,
    });
  }

  // ---- a CAPPED run continued in its own tree (queue row 1625) ----------------------------------
  /**
   * CONTINUE IN THIS TREE: the one press a CAPPED row offers.
   *
   * A run the gateway ends at its tool-call cap leaves everything where it is - dirty files, a commit if a late steer
   * got one in, and a TODO list with the items it never reached. Until this method, resuming that work meant a manager
   * writing `SPAWN IN <tree> | ...` by hand, from memory, in the assistant's own reply. This is the panel doing it from
   * the record instead:
   *
   *   1. the row must be a RUNNING row whose named run ended at the cap (lib/run-cap.js `capOf`). Anything else is
   *      refused by name - a row whose run died is STALE and its repair is Requeue, and a row still running has nothing
   *      to continue;
   *   2. the LANE is asked before anything is cut. The capped row released its lane when its run ended, so a dependant
   *      row may have taken those files in the meantime; two workers in one file is the defect this board exists to
   *      prevent, so a lane that was re-taken is a REFUSAL that names the holder, not a second worker;
   *   3. the brief is the FACTS of the tree, never prose: lib/continue-brief.js writes it from the row, the tree, the
   *      branch, the last commit, the dirty files and the leftover TODO list;
   *   4. a NEW session is cut in the SAME tree (`existing: true`, no thread, so the gateway mints a new one). The old
   *      session stays as the record of the run that stopped, which is what the row's attempt list draws;
   *   5. the row is linked to the new run in the same write that records it running, and the lane is re-taken by the new
   *      run simply existing: no entry is written for it, because the lane is derived from live runs.
   *
   * Returns `{ok, ...}` on success and `{ok:false, error, reason}` on a refusal - the route answers 409 for the two
   * refusals (not capped, lane re-taken) so a caller can tell them from a bad request.
   */
  async continueCappedRow(assistantId = null, taskId = null, { by = "reader" } = {}) {
    const rec = this.assistantRef(assistantId) || this.assistantRecord(assistantId);
    if (!rec) return { ok: false, code: "assistant-unknown", error: `no such assistant: ${assistantId || "(none)"}`, status: 404 };
    const id = Number(taskId);
    if (!(id > 0)) return { ok: false, code: "queue-id", error: "a continue needs the row's id", status: 400 };
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const tasks = out.tasks || [];
    const task = tasks.find((t) => Number(t.id) === id) || null;
    if (!task) return { ok: false, code: "queue-row", error: `no task #${id} in ${rec.name}'s queue`, status: 404 };
    if (task.state !== "running") {
      return {
        ok: false,
        code: "not-running",
        error: `#${task.id} is ${task.state}, not a running row - a continue is what a CAPPED row offers, and a ${task.state} row has nothing running to stop at a cap`,
        status: 409,
      };
    }
    const ctx = this.queueContext();
    const liveness = runLiveness(task, { jobs: ctx.jobs, isLive: ctx.isLive });
    if (liveness.live === true) {
      return { ok: false, code: "still-running", error: `#${task.id} is still running (${liveness.why}) - there is no capped run to continue`, status: 409 };
    }
    const cap = capOf(liveness.run);
    if (!cap) {
      return {
        ok: false,
        code: "not-capped",
        error: `#${task.id} did not stop at its tool-call cap (${liveness.why}), so the row's repair is Requeue, not Continue - nothing was cut`,
        status: 409,
      };
    }
    const tree = String(task.worktree || "").trim();
    if (!tree) return { ok: false, code: "no-tree", error: `#${task.id} names no tree, so there is nothing to continue in`, status: 409 };
    // 2. THE LANE, ASKED BEFORE ANYTHING IS CUT. A live peer on any file this row claims has taken the lane the capped
    // run released; the refusal names it, because "the lane moved" with no name is a sentence nobody can act on.
    const holders = this.taskLaneHolders(tasks, task);
    if (holders.length) {
      const holder = holders[0];
      const files = (holder.files || []).join(", ");
      const who = holder.jobId ? `job ${holder.jobId}` : holder.thread ? `thread ${holder.thread}` : "a live run";
      return {
        ok: false,
        code: "lane-taken",
        holder: { id: holder.id, thread: holder.thread || null, jobId: holder.jobId || null, files: holder.files || [] },
        error: `#${task.id} cannot continue in ${tree}: the lane ${files} was taken meanwhile by #${holder.id} (${who}${holder.status ? `, ${holder.status}` : ""}) - two workers in ${files} is the defect the lane exists to prevent, so nothing was cut`,
        status: 409,
      };
    }
    // 3. THE FACTS, from the tree itself.
    const facts = await this.treeFactsForContinue(tree);
    const listKey = typeof this.todos?.keyFor === "function" ? this.todos.keyFor({ project: task.project || rec.project || null, path: tree }) : null;
    const items = listKey ? this.todos?.items?.(listKey) || [] : [];
    const brief = continueBrief({ row: task, tree: facts.tree, branch: facts.branch || task.branch || null, head: facts.head, dirty: facts.dirty, todos: items, cap });
    // 4. THE CUT: a new session in the SAME tree. `existing` + `resumeDir` is the shape lib/jobs.js treats as a
    // continuation into a known tree (its dirty-tree rule exempts exactly this), and no `thread` is passed on purpose -
    // that is what makes this a new session rather than a reply into the one that stopped.
    let job = null;
    try {
      job = await this.jobs.create({
        prompt: brief,
        existing: true,
        resumeDir: facts.tree,
        cwd: facts.tree,
        project: task.project || rec.project || null,
        origin: { kind: "continue-capped", by, rowId: id, from: liveness.run?.id || null },
        model: this.jobs.modelFor(currentThread(task)) ?? liveness.run?.model ?? null,
        budget: liveness.run?.budget ?? task.budget ?? 1800,
        // NO todoSeed: the list is already in the brief with its ids, and seeding it again would duplicate every item.
        anchorCwd: true,
      });
    } catch (err) {
      const reason = String((err && err.message) || err);
      this.journalAdd("continue-refused", currentThread(task) || null, `#${id} was not continued: ${reason} - nothing was cut`);
      return { ok: false, code: err?.code || "continue-failed", error: reason, status: 409 };
    }
    // 5. THE ROW, in one write: running again, on the new run, with a reason that names what it continues.
    const written = this.linkContinuedRow(rec, task, job, { by, from: liveness.run?.id || null, cap, todos: items });
    this.journalAdd("continue", job.thread || null, `#${id} continued in ${facts.tree} on run ${job.id}: ${cap.calls} of ${cap.cap} calls spent, ${items.filter((i) => i.status === "todo" || i.status === "doing").length} TODO item(s) left`);
    this.persist();
    this.emit();
    return {
      ok: true,
      action: "continue",
      label: CONTINUE_LABEL,
      taskId: id,
      tree: facts.tree,
      branch: facts.branch || task.branch || null,
      head: facts.head,
      dirty: facts.dirty,
      cap,
      todos: items.length,
      brief,
      jobId: job.id,
      runId: job.runId || null,
      thread: job.thread || null,
      row: written?.task || null,
      queue: this.queueView(rec.id),
    };
  }

  /**
   * The git facts a continue's brief is written from: the tree path as git spells it, the branch checked out, the last
   * commit on it and the files `git status --porcelain` names. A read that fails is `null`/`[]` rather than an
   * exception: an unreadable fact must not stop the continuation, and the brief says "(no commit)" instead of inventing
   * one.
   */
  async treeFactsForContinue(tree) {
    const at = String(tree || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const runRaw = async (...args) => {
      try {
        const { stdout } = await panelChildren.exec(SCOPE_PANEL, "git", ["-C", at, ...args], { timeout: 20_000, kind: "git", maxBuffer: 1024 * 1024 });
        return stdout === undefined || stdout === null ? null : String(stdout);
      } catch {
        return null;
      }
    };
    const run = async (...args) => {
      const out = await runRaw(...args);
      return out === null ? null : out.trim();
    };
    const head = (await run("rev-parse", "HEAD")) || null;
    const branchRead = await run("rev-parse", "--abbrev-ref", "HEAD");
    const branch = branchRead && branchRead !== "HEAD" ? branchRead : null;
    // NOT TRIMMED: git indents an unstaged change with a leading space (" M README.md"), and trimming it would cut the
    // first path by one character - the bug this line exists to keep out.
    const status = await runRaw("status", "--porcelain");
    const dirty = !status
      ? []
      : status
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => {
            const rest = l.slice(3).trim();
            const arrow = rest.lastIndexOf(" -> ");
            return arrow >= 0 ? rest.slice(arrow + 4).trim() : rest;
          })
          .filter(Boolean);
    return { tree: at, branch, head, dirty };
  }

  /**
   * The queue write a continue owes: the row is running again on the new run, its attempt list carries the new thread,
   * and its reason says what it continues. One read-modify-write of the same file the other queue doors use, so a
   * refused write is said rather than swallowed - the run is already going by the time this lands, and a row that could
   * not be written is a fact the caller reports.
   */
  linkContinuedRow(rec, task, job, { by = "reader", from = null, cap = null, todos = [] } = {}) {
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const tasks = out.tasks || [];
    const at = new Date(this.nowMs()).toISOString();
    const open = (Array.isArray(todos) ? todos : []).filter((i) => i.status === "todo" || i.status === "doing").length;
    const reason = continueReason({ row: task, from, cap, todos: { open }, at: `continued by ${by}` });
    const thread = job.thread || null;
    let next = tasks.map((t) => {
      if (Number(t.id) !== Number(task.id)) return t;
      const threads = Array.isArray(t.threads) ? [...t.threads] : t.thread ? [t.thread] : [];
      if (thread && !threads.includes(thread)) threads.push(thread);
      const threadTrees = isObject(t.threadTrees) ? { ...t.threadTrees } : {};
      if (thread) threadTrees[thread] = { path: String(task.worktree || "").replace(/\\/g, "/"), project: t.project || rec.project || null };
      const threadRuns = isObject(t.threadRuns) ? { ...t.threadRuns } : {};
      if (thread) threadRuns[thread] = job.id;
      const attempts = Array.isArray(t.runAttempts) ? t.runAttempts.slice() : [];
      attempts.push({ thread, tree: task.worktree || null, branch: job.branch || null, runId: job.id, at, via: "continue", status: job.status || "running", live: true, folded: false });
      return {
        ...t,
        state: "running",
        runId: job.id,
        thread,
        threads,
        threadTrees,
        threadRuns,
        runAttempts: attempts,
        startedAt: at,
        doneAt: null,
        doneBy: null,
        reason,
        attempts: (Number(t.attempts) || 0) + 1,
      };
    });
    next = next.map((t) => (Number(t.id) === Number(task.id) ? { ...t, capped: undefined } : t));
    try {
      writeQueueFile(file, next, out.nextId);
    } catch (err) {
      const said = String((err && err.message) || err);
      this.journalAdd("continue-row-unwritten", thread, `#${task.id} was continued on run ${job.id}, but its queue row could not be written: ${said}`);
      return { ok: false, error: said, task: null };
    }
    return { ok: true, task: next.find((t) => Number(t.id) === Number(task.id)) || null };
  }

  // Post a reply into a worker's thread. The only way this module can change a worker's course, and it
  // is reached only from an explicit reader action or from an autonomy the reader turned on.
  async answerThread(thread, text, { source = "reader", alertId = null, autonomy = null, origin = null } = {}) {
    const body = String(text || "").trim();
    if (!body) throw new Error("the reply is empty");
    const first = this.jobs.firstOfThread(thread);
    if (!first) throw new Error(`unknown thread: ${thread}`);
    // The backstop for every caller of this method \u2014 the assistant's own TO, the reader pressing Send on a draft,
    // and whatever comes next. A run is never posted into a worker that is already turning (see Jobs.busyFor): that
    // is how one thread ends up with three runs editing the same files. A refusal is a decision, not a failure, so it
    // carries a code the route answers with a conflict and the panel can say out loud.
    const hold = this.jobs.busyFor(thread);
    if (hold.held) {
      const err = new Error(
        `${hold.where === "thread" ? "that thread" : "that worktree"} already has a live run (${hold.by
          .map((b) => `${b.id} ${b.thread} ${b.status}`)
          .join(", ")}) \u2014 a reply would start a second run on the same files, so nothing was sent. Steer the running turn instead, or wait for it to end.`,
      );
      err.code = "thread_busy";
      throw err;
    }
    // WHERE this reply runs: the tree the thread was created for, and only while that is still a tree of its own.
    // `stat().isDirectory()` said yes to the empty folder a release leaves behind — where every `git` call walks up
    // to the project's PRIMARY checkout — and fell back to the record's `cwd` when the folder was gone, which is the
    // same dead path. Both started a run whose cwd was not its own tree (the 0.62.1 boot: job 5ba56bf1, a TO line
    // replayed at thread wtgui-prove-two-assistants-running-4f046, released hours earlier). A refusal is journalled
    // by NAME with the tree and the checkout the run would have worked in, because the alternative is a reply that
    // silently edits the reader's own checkout. See ../own-tree.js.
    const tree = await replyTree(first);
    if (!tree.ok) {
      this.journalAdd(
        "reply-tree-refused",
        thread,
        `reply into ${thread} refused: ${tree.refusal} — nothing was sent and no run was started. A resume is not a new tree: open a new agent in a real worktree if its work still needs doing`,
      );
      const err = new Error(`${tree.refusal} — nothing was sent and no run was started. A resume is not a new tree.`);
      err.code = "tree_released";
      err.tree = tree.named;
      err.checkout = tree.instead || tree.outer || null;
      throw err;
    }
    const dir = tree.dir;
    const job = await this.jobs.create({
      prompt: body,
      thread,
      reply: true,
      resumeDir: dir,
      cwd: dir,
      // The record a turn's head draws its chip from. A caller that KNOWS what caused the turn hands its own record
      // in (a TO line's delivery names the seat that sent it, queue row 1171); everything else keeps the reply's own
      // shape, whose chip reads "assistant" or nothing at all.
      origin: origin && typeof origin === "object" ? origin : { kind: "assistant-reply", by: source, autonomy: autonomy || this.settings.autonomy },
      model: this.jobs.modelFor(thread) ?? first.model ?? null,
      budget: first.budget ?? 1800,
      maxTurns: first.maxTurns ?? null,
      // The tree the CARD is filed under, not the raw owner record: a card the old attach fallback filed on a
      // parent checkout must not hand that parent down to its replies (lib/job-trees.js `filedOwnerPath`).
      ownerPath: filedOwnerPath(first) || null,
    });
    // The row this reply is the resume of, if a queue row names that thread: the run id moves on the row here, at the
    // one moment it exists. A file that cannot be written is journalled by `linkResumedRun` and never fails the turn.
    this.linkResumedRun(thread, job);
    const a = alertId ? this.alerts.find((x) => x.id === alertId) : null;
    if (a) {
      a.status = "answered";
      a.closedAt = nowIso();
      a.answeredBy = job.id;
    }
    this.journalAdd(source === "reader" ? "answered" : `answered-${source}`, thread, clip(body, 200));
    this.persist();
    this.emit();
    return job;
  }

  // A draft the reader can send. Kept separate from answerThread so the two-button shape in the panel
  // (Send / Ignore) has one call that only ever drafts.
  draftFor(id) {
    const a = this.alerts.find((x) => x.id === id);
    return a?.draft || null;
  }
}

