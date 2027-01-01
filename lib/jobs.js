// Agent supervision over the Hermes HTTP Runs API.
//
// The panel used to spawn `hermes chat -q --format stream-json` and read its stdout. That gave
// fire-and-forget plus a transcript, but no handle on a LIVE turn: nothing could course-correct an
// agent that had already started, and every run died with the panel. The Runs API on the gateway's
// api_server replaces the child process with something addressable:
//
//   POST /v1/runs                 -> {run_id} at once; the run outlives this request
//   GET  /v1/runs/{id}/events     -> SSE: tool.started(tool,preview) / tool.completed(tool,duration,
//                                    error,preview) / message.delta(delta) / message.interim(text,
//                                    already_streamed) / approval.request / subagent.* / run.*
//   POST /v1/runs/{id}/steer      -> {"input": "..."} injected at the next tool boundary
//   POST /v1/runs/{id}/stop       -> cooperative interrupt
//   GET  /v1/runs/{id}            -> status, output, usage, pending_steer
//
// Verified live before this was written; see docs/runs-api-phase0.md for the probe, and
// docs/hermes-runs-api-patch.md for the five per-run knobs the stock API does not carry (cwd,
// max_turns, run_budget are sent below; a gateway without the patch ignores them).
//
// Two jobs the CLI used to do and the panel now owns:
//   * the worktree. `hermes -w` made one; here the panel runs `git worktree add` and hands the path
//     to the run as `cwd`.
//   * the thread. `-c <name>` resumed a named session; the Runs API continues on `session_id`, so a
//     panel thread name is now the session id, unchanged.
import { usageStats, sessionUsage, sessionIndex, toolSecondsFromLines, forgetSessionUsage, SessionSpendStore } from "./session-usage.js";
// PER-TURN LATENCY (queue row 1256): the gap from a tool result to the next tool call, and the time a run spent
// waiting on a person. Arithmetic over the job record, so a test can walk a whole turn with a virtual clock.
import { closeParkIfGone, noteToolCall, noteToolResult, openPark, turnLatencyPayload } from "./turn-latency.js";
// How much a turn ADDED to its session's context, read out of the gateway's own call lines (queue row 1104): the
// turn head draws that one figure instead of the summed throughput, which measures reads rather than fullness.
import { turnContextGrowth } from "./turn-context-growth.js";
import { CLARIFY_REFUSAL, createClarifyCapability, probeClarifyRoute } from "./clarify.js";
import { unwrapToolText } from "./tool-text.js";
import { completionPayload, outcomeFrom, readReport, withdrawnEndingLine } from "./completion.js";
// THE TOOL-CALL CAP (queue row 1625): the settle records whether this run spent its whole budget, and the summary
// serves that record so the queue row can say CAPPED with the count it spent instead of STALE.
import { capHit } from "./run-cap.js";
import { parseTodoLines, proposeClosed, todoBlock, todoCounts } from "./todos.js";
// The review lane's close reason: one function owns how a job's outcome reads as a sentence, so the delivery's
// fallback summary and every other surface cannot word the same close two ways.
import { closeReason } from "./review-inbox.js";
import { turnHandleBrief } from "./turn-read.js";
// The COLLISION line a worker may write in its final message, and the target it names: one grammar, owned by the
// detector's module so the brief, the parse and the record cannot drift. `resolveCollisionTarget` needs the board's
// rows, which the Jobs instance already has for the queue's own project names.
import { brokenCollisionLines, parseCollisionLines, resolveCollisionTarget } from "./collisions.js";
import { linksFromQuestion } from "./clarify-links.js";
// What a LATE answer carries: the digest the card records at ask time (lib/clarify-answer.js), and the ending the
// close writes beside it. Jobs owns the ask and the close, so it captures both here rather than re-deriving them
// later, when `j.question` is gone and the run's own state with it.
import { resumeContextFor, resumeEndingFor } from "./clarify-answer.js";
// The code an ask at the cut is thrown with, so `create()` can tell an answered-later question from a failed cut
// (lib/turnover-ask.js owns the code and the resume that follows it).
import { TURNOVER_ASK_CODE, freshBaseAskTitle } from "./turnover-ask.js";
import { campaignOwnerRefusal, planTurnoverCut, turnoverBranchesOf, turnoverTreePath } from "./project-turnover.js";
// WHO THE GATEWAY IS NOW (lib/gateway-boot.js): the boot id or pid+uptime a card quotes when the run it was
// watching is gone, and the one conversion of the gateway's process-start fingerprint into a wall clock.
import { bootOfBody, gatewayStartMs, proofText, restartProof } from "./gateway-boot.js";
// THE BOUNDED RE-READ OF A RUN'S STATUS (lib/run-status-retry.js): a stream that ends without a terminal event is
// not a verdict, so the status endpoint is asked again a few times before a card is written off on it.
import { answersText, normaliseRunStatusRetry, readRunStatusBounded, runStatusRetryBudget } from "./run-status-retry.js";

// The landing time box: which live runs are landings, whether one has pushed, the box the brief's gate declares, and
// the named repair an idle landing past its box carries on its card (lib/watchdog.js). A leaf module with no import
// of jobs.js, so the Jobs heritage chain can read it without a cycle.
import { hasToolInFlight, isPushCall, landingBoxOf } from "./watchdog.js";

// A record's comparison forms, computed once per record object. `treeKindFor` walks the whole branch-parents book
// for EVERY row a snapshot carries, and it re-normalised every record's path and branch on every one of those rows -
// two regex passes per record per row. Measured 2026-11-24: ~400ms of a 1.3s snapshot build at 155 rows. Records are
// replaced rather than mutated (see `liftKind`), so a WeakMap keyed by the record cannot go stale.
const normKindPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const kindForms = new WeakMap();
function kindFormsOf(rec) {
  let hit = kindForms.get(rec);
  if (hit) return hit;
  const branch = String(rec.branch || "");
  const branchTag = branch && tagOf(branch) ? String(tagOf(branch)).toLowerCase() : "";
  hit = { tree: String(rec.tree || "") ? normKindPath(rec.tree) : "", branch, branchTag };
  kindForms.set(rec, hit);
  return hit;
}
// Every clarify question the panel has asked, and how each settled (the header's Clarify popup reads it). The job
// record holds ONE question and only while it is open, so the durable list lives beside the job store instead.
import { ClarifyHistory, closedWhyFor } from "./clarify-history.js";
// The four-direction rule, classified as SHAPE at the seam where a card's choices arrive. Pure, never blocking: a card
// that cannot be raised strands the run parked on it, so this annotates the record and nothing else. `RECOMMENDED_TAIL`
// lives here too, so the room's lettered choices and the shape check read one definition of "marked recommended".
import { checkChoices, checkAsk, RECOMMENDED_TAIL } from "./clarify-shape.js";
// A question that offered NO choices but ended in a numbered list was still asking a multiple choice: the list
// reads back as the options it always was, so the card draws buttons and the room sends letters to press instead of
// a wall to read. Its wiring here is the same as the room's: lib/jobs.js `waitsOf` lifts for the message, and the
// `clarify.request` seam lifts once for the card, so both surfaces offer the same options.
import { numberedChoices } from "./clarify-numbered-choices.js";
import { ownerAskLine, ownerAskMessage, ownerAskOpen, ownerAskSettle, ownerWindow } from "./clarify-owner.js";
// The scratch line every spawn prompt carries: lib/paths.js owns the directory, so the wording and the path it
// names cannot drift apart from the one Settings offers to empty.
import { scratchLine, statePaths, sweepRunScratch, STATE_DIR_NAMES } from "./paths.js";
// A TODO tail belongs to a worktree, so the tail's own guard asks the cheap tree question (a `.git` of its own)
// before it hands a run a list it cannot reconcile.
import { treeOnDisk } from "./own-tree.js";
// Where a run's work actually is. `ownerPath` is the card's field, not the run's directory: a card attached by the
// old fallback carries the checkout that CONTAINS its tree, and every guard that read ownerPath first then answered
// for the reader's own checkout (lib/job-trees.js has the case). cwd decides.
import { filedOwnerPath, hasTreeOfItsOwn, jobTreePath, treeClaimOf, treePathsOf, turnEndedMs, turnUnfinished, worktreeRootIn } from "./job-trees.js";
// A CUT'S OWN CEILINGS (queue row 1468): the checkout's share of the cut's 90 s, stated once, and the sentence a
// starved cut says instead of `git -C ... timed out after 90s`. The measurement behind the numbers is
// docs/reports/slow-cut-90s-2026-12-23.html and docs/reports/cut-ceiling-2026-12-23.html.
import { checkoutCeilingForRepo, cutCeilingError, FETCH_CEILING_MS, msText } from "./cut-ceiling.js";
import { HttpError } from "./errors.js";
// One wording for a held tree and its remedy, shared with the pre-flight route (lib/spawn-check.js) and with
// lib/assistant.js's row check. Nothing in that module reads this one, so the import is a leaf.
import { cutRefusalFor, dirtyFileNames, sentenceOf, treeFitnessRefusal, turnoverLandedRefusal } from "./spawn-check.js";
// The two failures a cut can meet, worded apart: a rule that refused it, and a filesystem that would not make it.
import { ERROR_KIND_REFUSED, cutFailure, refusedLine } from "./cut-refusal.js";
// The reuse policy (queue row 323): the runs-API DEAD verdict a re-issue needs, the paragraph that tells a new
// agent work already exists in its tree, and the landed-tree refusal. Pure, so the cut and the pre-flight read the
// same sentences; `runStateOf` below is the one read this module hands them.
import { priorWorkBrief, heldRunTreeRefusal, reissueRefusal, resumeTreeOf, runEndedForHold, runVerdict, storeRunVerdict } from "./reuse-policy.js";
import { reasoningEffortForTurn, reasoningModelOptions } from "./reasoning.js";
// The sentence a worker gets about where its branch lands, and the branch identity a rename cannot change: the
// paragraph is keyed on the tree's PARENT branch, which is read from the cut record rather than assumed.
import { branchLandingLine, isLandingBranch } from "./branch-policy.js";
import { resolveLanding } from "./landing-policy.js";
// The reader's own landing rules for a PROJECT (config.json's `projects[].landingRules`), and the paragraph a
// worker's brief carries when it has them. A run's `project` names the project; a reply that names none is resolved
// by its tree, because the panel's reply route hands over the directory and not the project. Not lib/project-rules.js,
// which is the projects[].rules store the board's rules bar draws.
import { projectForRun, projectRulesBrief } from "./project-landing-rules.js";
import { projectRulesBlock } from "./project-rules.js";
import { gateBrief } from "./project-gate.js";
import { tagOf } from "./tree-names.js";
import { deadBookRecords } from "./parent-book-prune.js";
// The third base-ref kind: a tree cut on a local turnover branch the panel has to FIND. The rule (three conditions),
// the question a cut owes the reader when nothing qualifies, and the worker's brief all live there.
import { TURNOVER_BASE_KIND, resolveTurnoverBase, turnoverBaseBrief } from "./turnover-base.js";
import { BRANCH_KINDS, CHILD_KINDS, isTurnoverBranch, planCut, planTurnoverContainer, rootBranchName, implementationAtRootRefusal } from "./branch-kind.js";
import { FRESH_BASE_ASK_CODE, FRESH_BASE_CHOICES, FRESH_BASE_LABELS, freshAskProjectFor, freshBaseAskBody, freshBaseForCut, freshBaseGrantFor, freshBaseGrantHolds, remoteTipForCut } from "./fresh-base.js";
// The ONE list that decides "local only" for a kind: the record stamps it at the cut and the push rule reads it, so a
// kind cannot be local only in one half and not the other (lib/push-permissions.js). `readerLifted` is the same
// module's one answer to "did a PERSON lift this", which the landing paragraph reads instead of the bare flag.
import { LOCAL_ONLY_TREE_KINDS, readerLifted } from "./push-permissions.js";
import { isMainName } from "./parents.js";
import { treeSlug, phraseOfBranch, phraseRefusal } from "./tree-slug.js";
// The containers a run starts outlive its process tree, so they are the panel's to clean up: the two labels a worker
// is told to put on them, and the teardown this file calls once at a settle (lib/container-teardown.js also owns the
// close gate and the on-demand route behind it).
import { containerBriefFor, teardownSettledTree } from "./container-teardown.js";
// A pipeline is a TASK's stage sequence (a PDL document carried as `pipelineRun` on a queue row); a TREE has none.
// This module keeps the one thing a tree still stores about a stage: the WAIT its settle registers, in the tree wait
// book (lib/pipelines.js `TreeWaits`), because a review loop outlives the 80-job ring.
import { reviewWaitFor, reviewExitOf, reviewGateFor, readReviewExit, reviewReadOf, settleWait, claimWait, renderPrompt, waitIsDue, stageRunWaitFor, isRunWait } from "./pipelines.js";
// The timer advances through the SAME rail the driver does, so a review loop's answer edge and its cap are decided
// in one place (lib/task-pipeline-drive.js `nextStageOf`, `reviewEdgeOutOf`).
import { nextStageOf } from "./task-pipeline-drive.js";
// Every pipeline the board SHIPS is a PDL document in `config.pipelineBundleFile`. The stage timer reads the same one
// file through lib/pipeline-source.js as the window, the queue picker and the import, so a wait registered from a
// document is registered from the document the row is actually running.
import { readPipelineSource } from "./pipeline-source.js";
import { pipelineById } from "./pipeline-bundle.js";
// The approval window's fallback, held once: lib/hermes-config.js owns the value the gateway reads, and this
// module borrows it. It used to be a copied literal, because hermes-config.js imported `hermesHome` from here.
import { APPROVAL_TIMEOUT_DEFAULT as APPROVAL_WINDOW_DEFAULT } from "./hermes-config.js";
// Where Hermes keeps its files, which key the gateway wants and what a request looks like: not the run
// supervisor's business any more, so it lives in lib/hermes-runtime.js.
import {
  apiConfig, gatewayIdentity, hermesHome, lastSeenIso, makeThreadName, normaliseAttachments, previewRequest, readKeyFromEnvFile,
 } from "./hermes-runtime.js";
// WHICH PROFILE SERVES A RUN, and the door its requests go to (queue row 1027): the resolver names the base from the
// live gateway's served_profiles, and `jobDoor` answers the url and the key at the moment a request is sent. The key is
// never stored on a job - only the profile's name and the base that accepted it.
import { DEFAULT_GATEWAY_PROFILE, jobDoor, panelDoor, pickGatewayProfile, resolveGatewayProfile, servedProfiles, unservedAnswerOf } from "./gateway-profile.js";
// The panel's child supervisor. Every git helper a turn starts is registered under that job's scope, so a
// settle (or a cancel that settles) kills the tree instead of leaving a hook or a scan behind. `panelChildren`
// is the default so a Jobs built without the option still supervises; a test injects its own. `killTree` is the
// single-pid half, used by ONE caller: the reap's opted-in orphan policy (queue row 1716).
import { killTree, panelChildren, scopeForJob } from "./child-tree.js";
import { existsSync, readFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
// THE QUEUE'S OWN READER, for the spend store's retention sweep (queue row 1334): which cards are still open is a
// question the queue files answer, and this module already parses them, caps them and caches the read by stat. It
// imports no part of this file, so the dependency runs one way only.
import { readQueueFile } from "./assistant/queue.js";
// The backup naming convention the sweep's quarantine follows: a short stamp under `backups/` beside the live file,
// never a long digit run (lib/state-backup.js), and the copy is sha256-verified before it is counted.
import { backupFile, displayPath } from "./state-backup.js";
// The one answer to "may this run take a steer right now?" lives in lib/steer-vocabulary.js, a leaf module that
// imports the page's own classic script (public/core/steerable.js, published on globalThis as `wtSteerable`), so
// the Steer control the card draws and this module's steer route can never disagree. Imported here because steer()
// moves into the Jobs heritage chain next, and a module in that chain cannot import lib/jobs.js.
import { approvalOpen, classifyRefusal, GONE, PAST_BOUNDARY, refusalText, STEER_CODE, steerableOf } from "./steer-vocabulary.js";
// The boot session pass (queue row 1077): the gateway's own session list, the sessions a live job still holds, and
// the explicit close that writes `ended_at` on everything else. A leaf module, so the heritage chain can read it.
import { reconcileSessionsAtBoot } from "./session-reconcile.js";

const MAX_LINES = 600;
const TAIL = 60;

// THE CONSOLE TAIL IS A PAGE, NOT A PROPERTY OF THE CARD (queue row 1639).
//
// MEASURED on the live panel, 2026-12-30: GET /api/jobs answered 2,050,368 bytes for 99 cards of which `lines` was
// 548,447 bytes (26.7 percent, 2,224 lines at 246 bytes each) and the page drew NONE of it - public/board/queue-
// detail.js is the only reader of that route and it keeps {thread, startedAt, status} to paint the queue's status
// chip. The console a reader opens draws `state.jobs` (the snapshot's own 40-line tail, server.js `boardJob`), never
// this route's array. So a card ships a PAGE: `lineCount` is everything the record holds, `linesOmitted` is what the
// page left behind, and the open set (a run that is live, or one the panel owes an answer about) always ships its
// whole tail because those lines ARE what the card is doing right now. A settled card ships `SUMMARY_LINES` unless
// the caller asks for more, exactly the shape the queue read took when it paged its archive (row 1649): the open set
// always, the archive a page, and the cut stated in its own fields.
const SUMMARY_LINES = 8;

// The tail a card ships when the caller names no page: the store's 60, unchanged for every caller that is not this
// route (a `job` frame, an attach/label/clear answer, the board's own pane), so nothing outside the jobs read moves.
export const JOB_TAIL = TAIL;

// The page a card gets: a caller passes a number, or a function of the card when the page depends on what it is
// (routes/jobs.js asks for the open set's whole tail and the archive's page from the same list).
const pageOf = (lines, j) => {
  const asked = typeof lines === "function" ? lines(j) : lines;
  const n = Number(asked);
  if (!Number.isFinite(n)) return TAIL;
  return Math.max(0, Math.min(Math.trunc(n), TAIL));
};

// THE WORKER'S OWN CLOCK AND THE PANEL'S OWN BEAT ARE TWO FACTS (queue row 1636).
//
// MEASURED: after the 3.72.1 to 3.72.4 bounce, a live run's card froze - its tool count stopped and its lines gained
// zero - while `lastActiveAt` went on advancing 69 s inside a 75 s window. The field a manager is told to trust for
// liveness was the SESSION row's last-used stamp, which this panel's own notes and every other turn on the thread also
// move; the run's own evidence had not moved at all. The two are now separate, and there are three clocks:
//
//   workerActiveAt(j)  the run's own last activity, dated by the EVENT's own timestamp where the gateway sent one. An
//                      event the panel hears late (the gateway replays its list on a re-attach) carries the instant the
//                      gateway stamped on it, so a card rebuilt from a replay does not read as "the worker just spoke".
//   panelBeatAt(j)     when this panel last wrote anything about the card - its POST line, a steer, the reaper's own
//                      stand-down. It proves the panel LOOKED, and nothing more.
//   sessionActiveAt    the thread's own last-use stamp, served beside them for the surfaces that mean "when was this
//                      thread last used". It is never a liveness clock for a run.
//
// `lastActiveAt` on the summary is the first of those, because that is the question a liveness reader is asking.
export function workerActiveAt(j) {
  const own = Number(j?.workerAt);
  if (Number.isFinite(own) && own > 0) return own;
  const lines = Array.isArray(j?.lines) ? j.lines : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line || line.src !== "run") continue;
    const at = Number(line.at);
    if (Number.isFinite(at) && at > 0) return at;
  }
  const started = Date.parse(j?.startedAt || "");
  return Number.isFinite(started) ? started : null;
}

/** When this panel last wrote a line of its own about this card, in ms, or null when it has written none. */
export function panelBeatAt(j) {
  const lines = Array.isArray(j?.lines) ? j.lines : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line || line.src === "run") continue;
    const at = Number(line.at);
    if (Number.isFinite(at) && at > 0) return at;
  }
  return null;
}

// THE INSTANT AN EVENT WAS PRODUCED, in ms: the gateway stamps every event with its own `timestamp` in seconds, and a
// build that sends none is dated by its arrival. Milliseconds are accepted too, because a stub gateway (and a test)
// may send either, and a figure twelve digits long is a date rather than a time of day.
function eventStampMs(evt, fallback = Date.now()) {
  const stamped = Number(evt?.timestamp);
  if (Number.isFinite(stamped) && stamped > 0) return Math.round(stamped > 1e12 ? stamped : stamped * 1000);
  return fallback;
}
// How long the gateway's own `hermes.status` kind=compression frame describes what a run is doing. A compaction is
// one summary call (63s was measured on this box, and a large session can take longer), so a frame older than this
// no longer explains a silence: the run is quiet for another reason by then.
const COMPACTION_FRAME_MS = 10 * 60_000;
// How many per-call durations one run record keeps. A long turn can make a few hundred calls; the cap is there so
// jobs.json growth stays bounded by KEEP_JOBS and not by the chattiest run. Newest entries win.
const TOOL_TIMING_CAP = 200;
// A streamed paragraph is ONE line, updated in place - but not one SSE frame per token: a fast model
// writes 30-60 fragments a second, and every fragment used to be a frame to each reader and a write to
// the store. Coalesced on a short clock, flushed at once before anything else joins the console so the
// order of lines is never in question.
const TEXT_FLUSH_MS = 120;
// THE UNATTACHED CARD'S ARCHIVE (queue row 1620). A card whose tree the panel RELEASED is finished work: it is not an
// agent anybody has to do something about, and until this existed nothing ever took it off the unattached list, so the
// card read as a graveyard of dead agents beside the live ones. Two numbers, both the reader's:
//
//   ARCHIVE_DAYS_DEFAULT   how many days a released card's last turn must have been over before it leaves the list
//                          (2). `config.archiveUnattachedDays` overrides it, 0 switches the archive off, and a
//                          fraction is taken as it is written - the reader asked for a knob, not for a menu.
//   ARCHIVE_SWEEP_MS       how often the store re-reads the claim on each unattached card (60 s). One `stat` per card
//                          is the whole cost, and a tree the reader deletes has to leave its card released in the same
//                          minute rather than at the next restart.
const ARCHIVE_DAYS_DEFAULT = 2;
const ARCHIVE_SWEEP_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
// A dropped run stream subscribes again after this, doubling to the ceiling. The gateway keeps each
// run's events and replays from a seq, so the wait costs the delay and nothing else.
const STREAM_RETRY_MS = 1000;
const STREAM_RETRY_MAX_MS = 15_000;
// Status-endpoint backstop. A streamed run only needs this to notice a silently dead socket,
// but a run on a gateway with no event stream has ONLY this poll to deliver its lines: 15s made
// the first thinking text wait a quarter of a minute, so poll-mode runs get a much shorter one.
const POLL_BACKSTOP_MS = 15_000;
const POLL_ONLY_MS = 2_000;
// How long an ephemeral run's session delete may take (queue row 783). It is fired after the settle and never awaited,
// so the bound exists to release the socket on a gateway that stopped answering - not to make anything wait.
const EPHEMERAL_DELETE_MS = 8_000;
// The console's wait line, written when a run's stream is subscribed and at no other moment. A live run can stand for
// a minute with an empty body: measured on run_1ab0c80b, POST at 15:09:01 and the first event of any kind at 15:10:24 -
// 82 s in which the card's HEAD said "no events yet · 56s" and its BODY said nothing at all, which is why a working run
// read as a dead panel. The sentence is about the GATEWAY: this panel holds the run's stream and has taken no event off
// it, and that is not evidence about what the model is doing. The age is drawn by the page from the line's own `at`
// (public/board/console.js `waitLineHtml`), so one push holds for the whole wait.
const WAIT_LINE_TEXT = "run started - the gateway has sent nothing yet";
// The label over an answer that never arrived as a delta (recordTerminalAnswer below). It is the one thing that tells
// a reader this paragraph is the run's TERMINAL RESULT and not prose that streamed: the words themselves are drawn by
// the console's own markdown renderer, exactly like any answer, so the sentence above them has to say how they got here.
const TERMINAL_ANSWER_LABEL =
  "⇢ the run's terminal result · this text arrived whole when the run ended, and it was never streamed as a delta";
// ...and the sentence for the one case where the run DID stream prose and its terminal result is different text: the
// paragraph is already on the console, the answer below it is the run's own last word, and the sentence above must not
// claim nothing ever streamed. recordRunAnswer picks between the two from the record itself (queue row 1228).
const TERMINAL_ANSWER_LABEL_OVER_PROSE =
  "⇢ the run's terminal result · this text arrived whole when the run ended, and the stream carried different text";
// The console's line counter is lib/line-seq.js's, so a method that moves into the Jobs heritage chain can
// import it: an ESM import cannot be assigned, so the counter cannot stay here once its writers leave.
import { foldLineSeq, nextLineSeq } from "./line-seq.js";

// The block the panel hands a run about its worktree's TODO list: the list WITH its ids, and the standing
// instruction to keep it current and to reconcile it against its own commits before finishing. `list` is what
// lib/todos.js holds for that tree — null when the tree has no list yet, and the block then says so rather than
// pretending there is one.
const todoBlockText = (list, where, project) => todoBlock(list?.items || [], { where, project });

// The paragraph that tells a worker it MAY ask for its own tree to go, and exactly how. It is handed in by server.js
// (only for a project with `releaseWorktrees` on) and it is the only place the grammar reaches a model: a worker that
// is never told about `RELEASE` can never use it. Deliberately conditional in its wording — the PR must ALREADY read
// MERGED, because the panel's gate is a fact about now, not a promise about later.
export const RELEASE_BRIEF = [
  "RELEASE — this worktree can ask the panel to remove it, because you never can: your shell is inside it and Windows keeps a busy directory.",
  "When this tree's work has LANDED (its pull request already reads MERGED) and the tree is clean, end your FINAL message with one line:",
  "  RELEASE <this worktree path> | <why it is finished>",
  "The panel decides after your turn has settled, from its own git and PR reads. A PR that is not merged yet, a changed file, or a run still holding the tree is a refusal with the reason written on the row — so do not ask early, and do not ask for a tree that is not yours.",
].join("\n");

// The paragraph that tells EVERY worker, on every turn, what a deliverable is and how to hand one back. It rides the
// same channel as the TODO block and the RELEASE paragraph — the prompt — because a marker nobody told the model
// about is a grammar nobody can use; the button and its list shipped without it, so a worker that produced a report
// and said so in prose left the reader with nothing to open.
//
// Two properties are load-bearing. NO line starts with `DELIVER`: the harvest reads lines that begin with the marker,
// so a paragraph a model echoes verbatim must not parse as a delivery (the marker is printed after `syntax:`/`example:`
// and the only target shown is a real path, never a `<…>` placeholder the parser would refuse out loud). And it is
// unconditional in a tree run — unlike RELEASE, which the project switches on — because a deliverable is what every
// finished row is judged by, whether or not that tree's list says so.
export const DELIVER_BRIEF = [
  "DELIVERABLES — a deliverable is a file or URL the reader can open, not a description of one. A sentence saying you wrote a report is not the report.",
  "When this turn produces one (a report, a page, a screenshot, a link), declare it with that one line in your FINAL message, one line per deliverable:",
  "  syntax: DELIVER <link|file|image> <target> | <title>",
  "  example: DELIVER file C:/path/to/report.html | The HTML report",
  "The target is the URL for a link, or the path for a file or an image — absolute, or relative to this worktree. The title is one short sentence: what it is, not what you did. The panel checks that the target exists, keeps the list and opens it; a line it cannot read is said on this card rather than dropped.",
  "A finished row with no deliverable is an incomplete row: if the reader has nothing to open, the work is not done, however complete the description reads.",
].join("\n");

// The paragraph that tells a worker it can REPORT an overlap the scan cannot see yet. A collision the panel detects is
// one it can prove from what two trees have touched; a worker often knows one is coming before that - the migration a
// sibling tree just changed, the fixture another run is rewriting. The line is the same grammar as QUEUE and MESSAGE:
// a leading marker, ONE pipe as the field break, so the worker's own sentence may contain colons and slashes.
//
// The note is filed against the REPORTING worker's tree (lib/collisions.js `recordNote`), never against the tree it
// names: the reporter is the row that can be pointed at, and a target that resolves to another live row of the same
// project is a reported collision and goes through the same assistants-first resolution as a detected one. A target
// that names nothing is the reader's, because no assistant owns the side the worker could not name.
export const COLLISION_BRIEF = [
  "COLLISIONS - two live trees in one project can be touching the same work: the same file, one tree's branch being the other's merge target, or two children of one turnover branch changing the same file. The panel proves the ones it can see from what each tree has touched and marks BOTH rows, naming the counterpart.",
  "If you can see one coming that the scan cannot, say it in your FINAL message, one line:",
  "  syntax: COLLISION <the other tree: its path, its directory name or its branch> | <what you see coming, and the files>",
  "  example: COLLISION coll-two | both of us are rewriting lib/report.js and docs/reports/plan.html",
  "One pipe, like QUEUE and MESSAGE: the target before it, your own sentence after it. The note is filed against YOUR tree. When the target names another row of this project the panel treats it as a collision and files it to both assistants' queues, exactly like one it detected itself.",
].join("\n");

// The paragraph that tells a worker HOW to ask a question the reader can act on: the `links` field, one label and one
// target each, so the card draws an anchor instead of a path the reader has to copy out of a sentence. It rides the
// same channel as the TODO, RELEASE, DELIVER and test paragraphs — the prompt — because a field nobody is told about
// is a field nobody sends. It is unconditional in a tree run: any turn may need to point the reader at a file or a
// page. It asks for an ABSOLUTE path because a relative one cannot be opened: the card has the asking turn's tree, but
// a path written "relative to the tree root" is a claim only the worker can check, and a wrong base opens the wrong
// file instead of failing.
export const CLARIFY_LINKS_BRIEF = [
  "LINKS ON A QUESTION - when a decision needs the reader to LOOK at something, pass it as `links` beside your question: one entry per thing, each with a `label` and either a `url` or a `path` (an http(s) URL, or an ABSOLUTE path to a file in your tree - `C:/.../docs/reports/thing.html`, not `docs/reports/thing.html`).",
  '  example: clarify(question: "...", choices: [...], links: [{ label: "the report", path: "C:/ProjectDevelopment/thing/.worktrees/my-tree/docs/reports/thing.html" }, { label: "the build", url: "https://example.test/run/7" }])',
  "A relative path cannot be opened: the card does not know which tree you mean, so it draws the path as plain text and says it is relative rather than opening the wrong file - write the absolute one, and the card opens it in the reader's browser.",
  "The card draws one anchor per entry in its Links section. A bare path inside the question text is linked too when it is absolute (with a relative path the card says it is relative instead), but a `links` entry is what puts a label on it.",
].join("\n");

// The paragraph that tells a worker that a finding worth the reader's time arrives as a REPORT and a CARD. The brief
// already said how to hand over a deliverable (`DELIVER_BRIEF`) and how to put a link on a question
// (`CLARIFY_LINKS_BRIEF`), but nothing said that research, a review, an audit or a measurement IS a report - so those
// findings arrived as prose in a chat panel the reader cannot reopen, search or cite. It sits beside LINKS because
// that is the card it names, and it is unconditional for a tree run, like DELIVER: any turn may be the one that finds
// something the reader has to open. A turn with no tree (the assistant's own reads, `anchorCwd: false`) does not
// carry it; the same standard reaches that turn through the assistant's STANDING RULES instead, which ride its
// preamble (lib/assistant/rules.js), and docs/worker-brief-report-cards.md says so.
//
// The last line is the point of the paragraph: a report and a card are one artefact and one decision, and a report
// with no card is a file nobody was asked to read. `reportBrief` on the Jobs instance is the override, the same shape
// as `gitBrief` and `linksBrief`.
export const REPORT_BRIEF = [
  "REPORT CARDS - a finding worth the reader's time arrives as a report and a card, not as a paragraph in the chat:",
  "Research, reviews, audits and measurements are written as a self-contained .html under `docs/reports/`, with the evidence inline and `file:line` citations - a page that opens on its own, with no server, no build step and no dependence on this transcript.",
  "A report is frozen at the version it measured: name that version in the page, and a later main is a new report, never an edit to the old one.",
  "Declare the report on a `clarify` card as a `links` entry with an absolute `path` and a label that says what it is (`the report`, `the audit`, `the benchmark`), and turn the recommended next steps into that card's choices, in the order you recommend them.",
  "A report with no card is a report nobody reads: the card is what puts the report and the decision in front of the reader at the same time.",
].join("\n");

// The paragraph that tells a worker how to spend its test budget: the focused set while it works, the whole suite
// only when the row asks for it. It rides the same channel as the TODO, RELEASE and DELIVER paragraphs, and for the
// same reason - a command nobody told the model about is one it will not run. The full suite is one `node` process
// per test file and minutes of a turn's clock, so the order matters: run what the change reaches while working,
// name the gate, and say what ran. `npm test` itself now REFUSES (tools/test-guard.mjs) and exits 1 with the gate
// list, so this paragraph names `npm run test:full` for the one run a row may ask for.
//
// It is GATED on the tree's own package.json carrying both scripts. The panel starts workers in projects that are
// not this one - a Gradle build has no `npm run test:changed` - and a brief naming a command the tree does not have
// is a lie a worker would spend a turn discovering. Absent either script, nothing is appended and the run is briefed
// exactly as it was before this paragraph existed. `testingBrief` on the Jobs instance is the override, the same
// shape as `deliverBrief` and `releaseBrief`.
export const TESTING_BRIEF = [
  "TESTING - the full suite is one node process per test file and takes minutes, so do not run it to answer \"did I break what I touched\".",
  "While you work, run the focused set: `npm run test:changed` runs the changed test file itself, the tests whose text names the files in this tree's diff, and the tests whose imports reach them. `npm run test:changed -- --list` prints the set without running it.",
  "For one cut, name the file you changed: `npm run test:module lib/the-file.js` runs the tests that name or import that file.",
  "Your gate is `npm run test:changed` plus the row's `verify:<surface>`; `npm run test:batch<N>` when the row names a batch; never `npm test` unless the row asks for the full suite.",
  "`npm test` refuses by design; the suite is `npm run test:full`, once, when the row asks for it, and say in your report what you ran and what it answered.",
].join("\n");

// The paragraph that tells a worker how to spend a TERMINAL CALL. It is unconditional for a tree run, like the
// DELIVER and LINKS paragraphs: every worker runs commands, and the one call this report measured at 152.2 s was a
// sleep-poll loop sitting on a Jenkins build inside a single terminal call. The numbers are the report's own
// measurements on this host (docs/reports/terminal-call-latency-2026-11-11.html), quoted so a worker can see why
// the rule exists instead of treating it as a style preference. The guard line is deliberate: the pre-execution
// guard is NOT a latency contributor, and an agent that edits terminal_tool.py to "make a call faster" is editing
// the wrong place.
export const TERMINAL_BRIEF = [
  "TERMINAL CALLS - how to run a command, and what never to do with one:",
  "Never poll a build inside one terminal call. Make ONE bounded request per call - `curl -m 8` - print the build state, and either re-check on the next turn or hand the wait to a background process or the panel's watcher. A sleep-poll loop is what turned a 1 s request into a measured 152.2 s call.",
  "Do not wrap a command in `bash -lc` when the binary can be run directly: login-shell startup costs 1,616 ms on this host against 115 ms for the command itself, and 3,060 ms inside an already-running MSYS shell.",
  "Bound every remote read: `--request-timeout 8` to `10` s on kubectl and `-m 8` to `10` on curl, not 30 to 60.",
  "Leave the pre-execution guard alone: its steady state is sub-millisecond per call (a process `create_time()` is 0.1 ms), and its 30 s is a fail-closed ceiling, not a cost. Do not edit `terminal_tool.py` to make a call faster.",
  "On this host `jenkins.prog.sefl.com` and `cscvk3smgmt.prog.sefl.com` currently fail DNS with `no such host` in 0.4 to 0.6 s. Read the resolver error before blaming your command: the host is not resolving, the command is not wrong.",
].join("\n");

// The paragraph that tells a worker how to REACH a remote. It is unconditional for a tree run, like the TERMINAL
// paragraph: any worker may clone a repository or add a remote, and an https URL is the one that asks a headless run
// for a password nobody is there to type, or drags a token into a URL that then sits in `git remote -v`. A project's
// own `rules` are stored on its config row and ride a brief as the PROJECT RULES block (lib/project-rules.js), but
// that block is the reader's one project; this paragraph is the ONE panel-wide lever, reaching every project's
// workers without a rules save. `gitBrief` on the Jobs
// instance is the override, the same shape as `terminalBrief`, `pageBrief` and the rest.
export const GIT_BRIEF = [
  "GIT REMOTES - clone and add remotes over SSH, never https:",
  "Any `git clone`, and any remote this run adds, uses an ssh URL - `git@host:path` or `ssh://` - never an `https://` one. An https remote asks a headless run for a password nobody is there to type.",
  "Where an existing checkout's `origin` is https, switch it with `git remote set-url origin git@host:path` BEFORE fetching, then fetch.",
].join("\n");

// The one line that tells a worker the repository may carry its own conventions, and that they are the worker's to
// follow. Nothing else in the brief names `AGENTS.md`: the gateway's native AGENTS.md chain is unproven on this host
// and the panel does not inject it, so a repo convention file reaches a run ONLY when a brief names it (this repo's
// own AGENTS.md says exactly that). It is gated on the file being there, so a tree that carries none - every fixture
// repository, every SEFL project without one - is briefed exactly as it was before this line existed.
export const AGENTS_BRIEF =
  "REPO CONVENTIONS - read `AGENTS.md` at the base of this tree when one exists, and follow it for repo conventions: it is the repository's own note on how work here is done, and nothing else in this brief will carry it.";

function agentsBriefFor(where) {
  try {
    return existsSync(path.join(where, "AGENTS.md")) ? AGENTS_BRIEF : "";
  } catch {
    return "";
  }
}

// The paragraph that tells a worker how to back a panel state file up. It rides every tree run for the reason GIT and
// TERMINAL do: a worker in any project can end up copying a file under `~/.wag/state` before editing it, and the
// habit that was there - `cp queue.json queue.json.bak-<epoch milliseconds>` - put seventeen thirteen digit numerals
// into one assistant's directory. A plain `ls` of that directory then handed the provider's PII filter twenty
// redactable numbers, and the next request was refused with a content-filter 403. The rule is a NAME, so the
// paragraph states the name and points at the tool that writes it. It is deliberately conditional about the tool
// ("where the tree carries it"): the panel starts workers in other projects, and those trees do not have
// `tools/state-backup.mjs`; the naming rule still applies, and a hand copy into `backups/` follows it.
export const STATE_BACKUP_BRIEF = [
  "STATE BACKUPS - a backup of a state file is a short stamp under `backups/`, never a millisecond epoch:",
  "It goes in a `backups/` subdirectory of the directory the live file belongs to, named `<file>.<YYYYMMDD-HHMM>` - `queue.json.20261202-0815`. A second backup in the same minute takes `-2`. A plain `ls` of the state directory then shows the live files and one `backups` entry, never a run of eleven or more digits: that run is what the provider's PII filter redacts, and the next request is refused with a content-filter 403.",
  "Where the tree carries `tools/state-backup.mjs`, copy the file with `node tools/state-backup.mjs <file>` instead of by hand; `node tools/state-backup-migrate.mjs` renames the old epoch names (a dry run first, then `--apply`). Never rename or delete a live `queue.json`, `charter.md` or `notes.md`.",
].join("\n");

// The paragraph that tells a worker what to do with an initiative: the board keeps the map, the worker's tree is a
// member of it, and nothing else in the brief says so. It rides every tree run for the reason GIT and REPORT do - a
// route nobody is told about is a route nobody calls - and it is deliberately careful about the two ways a worker can
// damage the map: attaching a tree to an initiative that does not cover it, and creating an initiative nobody asked
// for. Both of those are the reader's decision, so the paragraph sends them to a clarify card and says plainly that a
// card is a question while a write is a silent decision.
//
// The tier is NOT described here as a rule the worker applies: the panel decides it, and the answer to the POST says
// which happened (202 asked, 200 changed). A worker that tried to read the tier itself would be a second opinion
// about the reader's setting, and the two would drift. `worktreeBriefFor` appends the run's assistant id, because the
// `by` field is what the history records and what the `own` tier compares against the attachment's actor.
export const WORKTREE_BRIEF = [
  "INITIATIVES - the board keeps a map of the big pieces of work and the worktrees behind each one, and your tree is a member of it or it is not. After you cut a worktree or finish its work, look at that map before you end your turn: read it with GET /api/initiatives. The panel's URL is the one line in `$(git rev-parse --git-common-dir)/wtgui-hooks/panel`, and a loopback request is not challenged for a token.",
  "If one initiative plainly covers this tree, attach it: POST /api/initiatives/move with {tree, initiative, action: \"add\", by: \"<your assistant id>\"}. The settings tier decides whether that asks the reader, so do not try to work the tier out yourself: a 202 means the question is in the dock and you must NOT send it again (a second POST is a second question), and a 200 with changed true means it is attached. Attach only when the tree's subject is that initiative's subject - an unattached tree is normal, and a tree filed under the wrong piece of work is worse.",
  "If you think this tree belongs to an initiative that does not exist yet, do NOT create it and do NOT attach anything: raise a clarify card naming the tree and the initiative you would create, and let the reader decide. A card is a question the reader can answer; writing the map yourself is a silent decision nobody asked for.",
  "Every change you make carries `by` and is recorded in the initiative's history with its time, at every tier, so a removal can be judged against who attached the tree. Never edit initiatives.json by hand: the panel's routes are the only writer that records the actor.",
].join("\n");

// The brief as this run should read it: the assistant's own id written into the `by` field, because "your assistant
// id" is a thing a model will guess at, and a guessed actor is exactly what the history exists to prevent. A run with
// no assistant id (a check agent, a merge agent) sends `agent`, which is honest - it says the actor is a worker and
// not the reader, and the `own` tier then treats its attachments as somebody else's.
export function worktreeBriefFor(opts = {}) {
  const id = String(opts.assistantId || "").trim();
  return id
    ? `${WORKTREE_BRIEF}\nThis run's assistant id is "${id}" - send exactly that as by.`
    : `${WORKTREE_BRIEF}\nThis run carries no assistant id - send by: "agent", never "reader": the reader is the person, and a worker's change has to read as a worker's change in the history.`;
}

// The paragraph that tells a worker how to put a PAGE in front of the reader. It exists because the brief was silent
// about it, and silence is a gap a habit fills: an agent asked to "prove" a page launched its own browser with a
// scratch profile and `--new-window`, so every proof threw a fresh Edge window at the reader. The panel already owns
// the one honest opener (lib/open-url.js, POST /api/open-file and POST /api/open-url), and it now remembers a file it
// opened for five minutes so a repeat click does not spawn again.
//
// It is unconditional for a tree run, like the DELIVER and TERMINAL paragraphs: any turn may need to show a page, and
// the rules are the same for a report, a dev-server page and a deliverable. The last line is the leak that outlives
// the turn: a scratch `--user-data-dir` browser is a process nobody closed, and on a panel that starts a dozen runs a
// day those are the windows the reader keeps finding.
export const PAGE_BRIEF = [
  "SHOWING A PAGE - a page is proved by a test or a headless capture, never by a browser window thrown at the reader.",
  "When the reader has to LOOK at a local page, do not launch a browser yourself: declare it with DELIVER, or put it on the question as a `links` entry, and the panel's own open route opens it (POST /api/open-file, or the anchor the card draws) in the browser this machine is registered to use - one tab in a window the reader already has. For an http(s) page the route is POST /api/open-url.",
  "If you open one yourself, open a PLAIN TAB: one argv element, no `--new-window` and never your own `--user-data-dir`. A second Edge window for the same file is the defect this rule exists to stop - the panel opens a given file once and answers `reused` to the next click for five minutes, so a proof that launches its own window is the only one still throwing windows.",
  "A scratch-profile browser you start must never outlive the run that started it: close it before you settle, or reuse the one you already have. Nothing you launched may still be running when the turn ends.",
].join("\n");


// THE TURN HANDLE, AS A WORKER READS IT (queue row 1621, wired for every worker under row 1630). Every console turn
// carries a reply arrow that writes `@turn <jobId>:<lid>` into the reply box, and `GET /api/turn/<jobId>:<lid>` answers
// that turn's own lines - but the text of the line and the route it names landed first, and the line reached only the
// ASSISTANT's standing brief (lib/assistant/briefing.js). A worker was handed handles by the reader and told nothing
// about how to resolve them, which is a chip that writes text nobody reads.
//
// So the line rides every tree run, from the one function that owns its wording (lib/turn-read.js `turnHandleBrief`),
// naming the panel's own port and the scoped example. It is GATED ON THE MOUNT rather than on a setting: server.js
// records the path on the store beside the row that builds routes/turn-read.js, and a panel that carries no such row
// carries no line. A brief teaching a route that answers 404 is worse than silence - it spends a call to learn what the
// panel already knew. `turnBrief` on the Jobs instance is the override, the same shape as `gitBrief` and `pageBrief`.

// The paragraph only where the tree can actually run it. Both scripts are required: the paragraph names both, and a
// brief that offers a command the tree does not have is worse than no paragraph at all.
function testingBriefFor(where) {
  try {
    const pkg = JSON.parse(readFileSync(path.join(where, "package.json"), "utf8"));
    const scripts = pkg && pkg.scripts;
    if (!scripts || typeof scripts["test:changed"] !== "string" || typeof scripts["test:module"] !== "string") return "";
    return TESTING_BRIEF;
  } catch {
    return "";
  }
}

// The shared leveled logger (lib/log.js) replaces this module's own copy of the one-line console.log:
// one level switch for the whole process.
import { log } from "./log.js";

// The runs API's terminal words and the predicate over them live in one leaf module, so a method moved into
// the Jobs heritage chain can import them. Imported back and re-exported here, so this file's surface is unchanged.
import { endedRunWord, TERMINAL_RUN } from "./run-words.js";
export { TERMINAL_RUN, endedRunWord };

// The word this gateway answers for a run its own registry no longer describes. It is not a status: the run is
// neither live nor finished, and nothing about it will ever settle, so a card left `running` on that answer reads
// "running" for as long as it sits on the board (measured: 48 minutes, while every sweep was told the gateway did
// not know the run). The word alone is not a verdict — a run that is only starting can answer it once — so what
// makes it evidence is repetition: see noteUnknownAnswer().
const UNKNOWN_RUN_STATUS = "unknown";
// Two consecutive unknown answers this far apart are the same thing said twice, not a flap. The orphan sweep runs
// every 15s, so in practice this is "the next sweep said it again".
const UNKNOWN_CONFIRM_MS = 15_000;
// HOW LONG A CHILD NOBODY CAN ATTRIBUTE IS WAITED FOR (queue row 1716). When the gateway cannot be asked, a process
// naming the tree is neither that run's work nor provably an orphan, and reaping on an attribution nobody made is
// the false reap row 1112 measured; standing down on it for ever is the dead chip row 1716 measured. So the reaper
// gives the gateway one minute - four 15s passes - to answer, says on the card that it cannot tell, and after that
// reaps and LEAVES the child, naming it. The wall-clock cap still bounds the runaway either way.
const ORPHAN_WAIT_MS = 60_000;
// How long a route probe's verdict stands for one gateway build. Long enough that a board spawning a
// dozen workers is not a dozen extra requests, short enough that a patched-and-restarted gateway is
// re-learned within a coffee — and `noteVersion` clears it the moment the version changes anyway.
const CLARIFY_PROBE_MS = 10 * 60_000;
// The budget one `GET /v1/capabilities` gets. Four seconds is a long time for a route that answers in
// 4-14ms from this box, so a spent budget is a hung or overloaded gateway rather than nothing at all -
// which is why `probe()` retries it once instead of reporting it as a verdict (lib/gateway-refusal.js).
const PROBE_TIMEOUT_MS = 4000;
// The one-line reason a fetch failed when nothing answered: undici says "fetch failed" and keeps the code
// that names the failure (ECONNREFUSED, ENOTFOUND, CERT_HAS_EXPIRED) on `cause`. The refusal sentence quotes
// this text, so a refused connection reads as itself instead of the wrapper's word.
function transportErrorText(e) {
  const message = String((e && e.message) || e || "the request failed");
  const code = String(e?.cause?.code || e?.code || "");
  return code && !message.includes(code) ? `${message} (${code})` : message;
}
// How many answers are kept on the card: enough to show the pair that settled it, not the sweep's whole history.
const UNKNOWN_ANSWER_CAP = 4;
// The gateway's word for a session whose head admission it has lost. The store refuses to claim a session while any
// of its rows is `started`/`unknown` and raises this, so a run admitted on that session is ACCEPTED and never
// claimed — measured twice on this board (run_741516853a…, run_b0632b9cdae5…), each ending `unknown_execution` in
// 3-4s while GET /v1/runs/<id> answered `queued` with `execution_generation: null`. The fence is per session and
// survives the gateway's own restart (docs/research/gateway-fence-endpoints.md), so a repair that re-posts to the
// same `session_id` inherits the dead session and queues for ever. See `lostSessionOf()` for the next turn's
// repair, and `replaceLostSession()` for the answer taken at the moment the panel learns it.
const LOST_SESSION_CODE = "unknown_execution";

// The gateway's own waiting window for a parked approval, mirrored from
// `tools/approval_context._get_approval_timeout` (`config.get("timeout", 300)`, clamped to the platform-safe
// ceiling). lib/hermes-config.js owns it as APPROVAL_TIMEOUT_DEFAULT and it is imported above; it is what is
// left when the panel has no reader wired (a bare Jobs in a test) or the file cannot be read at all.

// A URL is a deliverable like a file, and a busy run can announce a lot of them (a dev server, its HMR
// socket, the docs it printed). Enough to be useful, few enough that the popup stays a list.
const MAX_URL_ARTIFACTS = 24;

// Hosts that are a service on this box or this network, never a page someone merely linked.
const LOCAL_HOST = /^(localhost|0\.0\.0\.0|\[::1\]|::1|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9][a-z0-9.\-]*\.(?:local|internal|test|localhost))$/i;

// A URL that names a port, a loopback/private host or a `.local` name is an endpoint. Tool output is full of
// documentation links, so it is held to this test; the agent's own prose is not.
function isEndpointLike(raw) {
  try {
    const u = new URL(String(raw));
    if (u.port) return true;
    return LOCAL_HOST.test(u.hostname);
  } catch {
    return false;
  }
}
const TERMINAL_STATUS = { completed: "done", failed: "failed", cancelled: "cancelled", interrupted: "interrupted" };

// ---- WHAT REFUSED A RUN (queue row 1295) ---------------------------------------------------------
//
// MEASURED 2026-12-19: a run the provider refused at HTTP 402 ("This request would exceed your available credits
// given your current in-flight requests") had cut its tree, posted run_8e2edbd9e642458e84791d71812a1069, made
// fourteen tool calls and died. The command audit read the store, found no job for the line, and reported "no job
// exists for the <project> this line cut", so the board assistant hunted a cut bug for an hour while the truth was
// the provider's refusal. A 402 is not a dropped SPAWN line and not a missing cut: it is a REFUSAL, and the panel
// must say who refused the run and what they said.
//
// One classifier, written on the job record when the run ends, and every reader takes its answer from there: the
// card's console and its error line, the queue row's requeue reason (lib/assistant/queue-read.js reads `lastLine`),
// the completion notice, and the command audit (lib/spawn-check.js `refusalSentenceOf`).
export const REFUSED_BY_PROVIDER = "provider";
export const REFUSED_BY_GATEWAY = "gateway";

// The statuses a provider or a gateway answers a MODEL CALL with when it will not serve it. 402 is the one measured;
// 429 is a rate cap, 401/403 an auth or key refusal, 413/422 a body it will not take, and every 5xx is the provider
// saying the call failed. A 404 is deliberately NOT here: a run the gateway no longer holds is a LOST run, not a
// refusal, and reading one as the other would hide a real hole behind a refusal.
export const REFUSED_STATUSES = Object.freeze([401, 402, 403, 413, 422, 429]);
const HTTP_STATUS_WORD = /\bHTTP[/ ]?(\d{3})\b/i;
const PROVIDER_REFUSAL_WORDS = /\b(credits?|credit balance|insufficient|quota|rate.?limit|billing|payment|in-?flight|api.?key|unauthori[sz]ed|forbidden|rejected the request|overloaded|at capacity)\b/i;
// What a refusal sentence may carry of the refuser's own words. Long enough for the measured 402, short enough that
// a card's foot and a queue row's reason still read as a sentence.
const REFUSAL_WORDS_MAX = 400;

/** The status a refusal names in its own words, or null. Pure. */
export function refusedStatusIn(text = "") {
  const m = HTTP_STATUS_WORD.exec(String(text || ""));
  if (!m) return null;
  const code = Number(m[1]);
  if (!Number.isFinite(code)) return null;
  return REFUSED_STATUSES.includes(code) || (code >= 500 && code <= 599) ? code : null;
}

/**
 * The refuser's own words, with the wrapper taken off: the measured provider message arrives as
 * "OpenRouter rejected the request and retrying won't help: HTTP 402: This request would exceed ...", and the
 * reader needs the part after the status, not the wrapper saying the same thing twice. A text with no status in it
 * is already the words. Pure.
 */
export function refusalWords(text = "") {
  const said = String(text || "").replace(/\s+/g, " ").trim();
  const at = /\bHTTP[/ ]?\d{3}\b[)\]:;,.\s-]*/i.exec(said);
  const rest = at ? said.slice(at.index + at[0].length) : said;
  return rest.trim().slice(0, REFUSAL_WORDS_MAX);
}

/**
 * The one sentence a reader sees about a refused run, given what refused it. Pure.
 *
 * `kind` is the shape: `in-flight` (the run started and the provider refused the model call), `start` (the gateway
 * answered the POST non-2xx, so no run id was ever minted) or `no-tree` (a run cut for a line or a row that ended
 * interrupted with no tree recorded - refused before its tree existed).
 */
export function refusalSentence({ by = "", kind = "", status = null, message = "", job = {} } = {}) {
  const code = Number(status) > 0 ? ` (HTTP ${Number(status)})` : "";
  // A `no-tree` card's error names the restart the panel measured, and quoting that as the refuser's words would
  // read as a refusal sentence that says nothing refused it. Only a status the error itself names is quoted there.
  const words = kind === "no-tree" && !code ? "" : refusalWords(message);
  const said = words ? `: ${/[.!?]$/.test(words) ? words : `${words}.`}` : ".";
  if (kind === "no-tree") {
    return (
      `the run was refused before it recorded a tree${code}${said} It ended interrupted with no tree of its own, so ` +
      `this line never started: nothing is missing from the cut, and there is no tree to read.`
    );
  }
  if (kind === "start") {
    return (
      `the gateway refused to start this run${code}${said} No run was started and nothing ran, so this line never ` +
      `reached a worker: fix what the refusal names, then re-issue it.`
    );
  }
  const calls = Number(job?.toolCallCount) > 0 ? Number(job.toolCallCount) : null;
  const ran = calls ? ` The run had started and made ${calls} tool call${calls === 1 ? "" : "s"} before it was refused.` : " The run had started before it was refused.";
  const who = by === REFUSED_BY_GATEWAY ? "gateway" : "provider";
  return (
    `the ${who} refused this run${code}${said}${ran} The cut and the tree are not at fault${by === REFUSED_BY_PROVIDER ? ": wait for the provider to serve again or add credits, then re-issue the line." : "."}`
  );
}

/** A run cut for a line or a row, as opposed to the panel's own turn: its origin says so. Pure. */
function cutForWork(job = {}) {
  const kind = String(job?.origin?.kind || "").trim();
  if (kind === "assistant-spawn" || kind === "row-refresh") return true;
  if (String(job?.origin?.turnId || "").trim()) return true;
  return Number(job?.queueRow) > 0;
}

/**
 * ONE ORPHAN, ONE SENTENCE, AS THE REAP WROTE IT DOWN (queue row 1716). Pure: it reads the record `decideOrphans`
 * returned and nothing else, so the card's reason, the console line and the stored record cannot say three different
 * things about one process. The process is named by pid AND command line (a pid alone goes stale, queue row 1636), and
 * the decision - left or killed, with the cost of that choice - is part of the sentence, because the row's whole point
 * is that "reap stood down" said nothing at all.
 */
export function orphanSentenceOf(orphans = []) {
  const list = (Array.isArray(orphans) ? orphans : []).filter(Boolean);
  if (!list.length) return "";
  return list
    .map((o) => {
      const cmd = String(o.commandLine || "").replace(/\s+/g, " ").trim();
      const more = list.length > 1 && list[0] === o ? ` and ${list.length - 1} more` : "";
      return `an ORPHAN of the terminated run - pid ${o.pid}${o.name ? `, ${o.name}` : ""}${more}${cmd ? ` (${cmd.slice(0, 200)})` : ""}: ${o.why || "left it"}`;
    })
    .join("; ");
}

/**
 * What refused a run, read off the job record, or null when nothing did. Pure.
 *
 * A CUT FAILURE IS NOT A REFUSAL: `errorKind` "refused" or "worktree" is the assistant's cut vocabulary, and that
 * record keeps its own sentence (a rule that said no, or git that could not make the tree). Reading one as a
 * provider refusal would put the obstacle in the wrong place - the defect queue row 1038 undid for the kind refusal.
 */
export function runRefusalOf(job = {}) {
  if (!job || typeof job !== "object") return null;
  const status = String(job.status || "");
  if (status !== "failed" && status !== "interrupted") return null;
  if (job.errorKind) return null;
  const said = String(job.error || "").trim();
  const code = refusedStatusIn(said);
  const named = Boolean(code) || PROVIDER_REFUSAL_WORDS.test(said);
  const runId = String(job.runId || "").trim();
  if (status === "failed" && named) {
    const by = runId ? REFUSED_BY_PROVIDER : REFUSED_BY_GATEWAY;
    const kind = runId ? "in-flight" : "start";
    return { by, kind, status: code, message: refusalWords(said), sentence: refusalSentence({ by, kind, status: code, message: said, job }) };
  }
  if (status !== "interrupted") return null;
  // An interrupted run that recorded a tree is a turn the gateway or the panel ended, which is not this row's
  // subject. One cut for work that recorded NO tree was refused before its tree existed - with a run id or, when
  // the POST never minted one, without: both are a refused start, never a cut that went silently missing.
  if (!cutForWork(job) || hasTreeOfItsOwn(job)) return null;
  return { by: REFUSED_BY_GATEWAY, kind: "no-tree", status: code, message: refusalWords(said), sentence: refusalSentence({ by: REFUSED_BY_GATEWAY, kind: "no-tree", status: code, message: said, job }) };
}

// endedRunWord is lib/run-words.js's, imported above: one definition for the control verbs that move next.

// The live-run vocabulary is lib/live-status.js's, declared once there: load() and revive() move into the Jobs
// heritage chain in this landing, and a module in that chain cannot import lib/jobs.js. Imported back and
// re-exported here, because eight modules read these two names from this file (lib/cleanup-run.js,
// lib/paths.js, lib/restart-controller.js, lib/spawn-reuse.js, lib/verify-landed.js, lib/worktree-naming.js,
// lib/worktree-remove.js and lib/worktrees.js), and their import lines must not change.
import { isLiveJobStatus, LIVE_JOB_STATUS, UNKNOWN_JOB_STATUS } from "./live-status.js";
export { isLiveJobStatus, LIVE_JOB_STATUS, UNKNOWN_JOB_STATUS };

// ---- 429: the gateway's backpressure, not a failed run -----------------------------------------
// The knobs and the wait arithmetic moved to lib/jobs/gateway.js: pure functions over the panel's
// config and a response's headers, with no job and no store of their own, so they can be read and
// tested without the registry around them. The hold that spends them is still here, in the POST.
// Imported back for that use and re-exported unchanged, because tools/verify-429-hold.mjs and
// lib/jobs.test.js read these names from this file.
import { RETRY_429_DEFAULTS, retry429Settings, retryAfterMs, retry429DelayMs, fmtWait } from "./jobs/gateway.js";
export { RETRY_429_DEFAULTS, retry429Settings, retryAfterMs, retry429DelayMs, fmtWait };

// ---- the files an agent produced for the reader ---------------------------------------
// What counts as a produced file, and the sweep that adopts a run's untracked ones, live in
// lib/jobs/tree-record.js; `addFileArtifact` below still owns the record and imports `isArtifactPath` back.

// ---- the gateway this panel talks to -------------------------------------------------
// api_server is a Hermes gateway platform: it must be running, and it holds the provider
// credentials. Nothing here spawns an agent, so a stopped gateway is a clear failure at submit
// rather than a half-started child that dies silently.
//
// Re-exported, not defined here: `hermesHome`, `apiConfig`, `readKeyFromEnvFile`, `lastSeenIso`,
// `normaliseAttachments`, `previewRequest` and `makeThreadName` moved to lib/hermes-runtime.js, where
// lib/hermes-config.js and lib/hermes-models.js can reach `hermesHome` without importing this module.
// The exported names are unchanged on purpose: server.js and the verify harnesses read them from here.
export { apiConfig, hermesHome, makeThreadName, normaliseAttachments, previewRequest };

// The FIRST line of every brief the panel hands a worker: which kind of tree it is in, and what that means for the
// remote. A worktree the panel cuts is LOCAL ONLY by default (see lib/remote-writes.js for why), and the exception
// is the reader's — so this text is decided from the RUN's own options and never from what a brief happens to
// mention. Plain English, and the "will land" case NAMES the landing step, because a worker told to land without
// being told how invents its own.
//
// It is added to the run's INPUT, not to the stored prompt: the card keeps showing what the reader wrote, and
// lib/descriptions.js reads the opening sentences of that brief to describe a branch — a panel sentence there would
// become the branch's description. `previewRequest` is deliberately not widened to include it either: its contract
// is "the prompt and the clarify hint" (tools/verify-clarify.mjs pins that).
export function remoteWriteLine(o = {}, where = null) {
  const tree = String(where || o.cwd || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const remote = String(o.remote || "").trim();
  const base = String(o.baseBranch || o.base || "").trim();
  const landing = o.remoteWrite === "land" || o.landing === true;
  if (landing) {
    const push = remote ? `git push -u ${remote} HEAD` : "git push -u <remote> HEAD";
    const onto = base ? ` onto ${base}` : "";
    return (
      `WILL LAND: this worktree${tree ? ` (${tree})` : ""} is meant to land${onto} — commit on this branch, then push it and open a pull request: \`${push}\` and \`gh pr create --fill\`. ` +
      "The panel never pushes for you, so those two commands are yours to run. If you were told the work is local-only, stop and report instead of pushing."
    );
  }
  // The blanket rule is the DEFAULT policy's sentence, and a project may carry another (lib/remote-writes.js
  // `policyForProject`). Saying "local-only … a push will park and then fail" about a tree whose project ALLOWS pushes
  // is a false statement about the guard, and a worker believes it over the reader's own "push it" — so the caller hands
  // in the policy in force for this tree and the sentence follows it. No policy given is the default: local-only.
  const policy = String(o.branchPolicy ?? o.policy ?? "").trim().toLowerCase();
  if (policy === "allow") {
    return (
      `REMOTE WRITES ALLOWED: this project's push guard lets a push from this worktree${tree ? ` (${tree})` : ""} through without asking (remoteBranchPolicy: allow). ` +
      "Nothing pushes on its own, though: push a branch or open a pull request when the reader asks for one or when the work is meant to land, and not for a probe or a piece of research."
    );
  }
  if (policy === "deny") {
    return (
      `NO REMOTE WRITES: this project refuses a push from this worktree${tree ? ` (${tree})` : ""} outright (remoteBranchPolicy: deny) — ` +
      "do not `git push`, do not create a remote branch and do not open a pull request; report what you found instead."
    );
  }
  // The per-remote switch the reader turned on in Settings: the push is not parked on the permission box. It grants
  // "do not ask", never "push on your own", so the second sentence stays exactly what it was.
  if (o.allowPushWithoutAsking === true) {
    return (
      `REMOTE WRITES ALLOWED WITHOUT ASKING: this remote's "Allow push without asking" switch is on for this project, so a push from this worktree${tree ? ` (${tree})` : ""} goes through without a question. ` +
      "Nothing pushes on its own, though: push a branch or open a pull request when the reader asks for one or when the work is meant to land, and not for a probe or a piece of research."
    );
  }
  return (
    `LOCAL-ONLY: this worktree${tree ? ` (${tree})` : ""} is local-only — do not \`git push\`, do not create a remote branch and do not open a pull request. ` +
    "Report what you found; the reader will ask for a remote branch if this work is to land. " +
    "The panel's push guard refuses a push from a local-only tree and asks the reader for permission, so a push you attempt will park and then fail; report instead."
  );
}

// ---- line rendering, and the gateway's refusals --------------------------------------
// The one cluster in this file with no state of its own: an SSE event becomes the console lines the
// browser knows how to draw, and a refusal becomes a sentence. It lives in lib/jobs/console-lines.js
// so the translator can be read without the registry around it. `cleanPath` and `linesOf` are the
// tree-measuring half of the same cluster and are imported back; `clarifyText`, `runRefusal` and
// `toolGlyph` are exported from here as well, because lib/subagents.js and the verify harnesses have
// always read them off this module.
import { answerInLines, clarifyText, cleanPath, linesForEvent, linesOf, runFenceLine, runRefusal, runResultLine, statsFromUsage, stripAnsi } from "./jobs/console-lines.js";
import { boundQuestion } from "./clarify-body.js";
import { isArtifactPath } from "./jobs/tree-record.js";
// The store's write half (row 644, J2): schedulePersist, its debounce, KEEP_JOBS and the queued atomic
// write. Both names below stay on this module's surface for lib/assistant/read.js and
// test/job-store-atomic.test.js, which read them from lib/jobs.js.
import { writeFileQueued } from "./jobs/persist.js";
// The POST phase (row 644, J1's second half): postRun(), which sends the run and absorbs the gateway's 429.
// JobsPostRun is the base of the chain now, and it extends JobsRestore, so Jobs still reaches load() and
// controlContext through the same heritage it reached schedulePersist through.
import { jobRecord } from "./jobs/job-record.js";
// A run's wall-clock budget (queue row 915): the number a queue row, a SPAWN line and the reap all mean by "budget".
// One reader, so `create` cannot record one and `budgetSecondsFor` judge another.
import { budgetRefusal, budgetSeconds, budgetSecondsForKind } from "./run-budget.js";
// THE TREE READ BEFORE A REAP (queue row 1116): a live child in the run's tree, or a file written under it since the
// quiet window opened, is work - and a quiet stream is not a still tree.
//
// AND THE AUTHORITY THAT SAYS WHETHER THE CHILD IS EVIDENCE AT ALL (queue row 1716): a process naming the tree is work
// only for a run the GATEWAY still holds. `gatewayLiveness` turns the status read the boot settle already makes into
// alive / dead / unanswered, and `attributeChildren` files each process under one of them.
import { attributeChildren, gatewayLiveness, probeChild, RUN_ALIVE, treeLiveness } from "./tree-liveness.js";
// THE TREE READ BEFORE A LOOP NOTICE (queue row 1184): the newest write under a run's tree, stamped on the job for
// lib/loop-wake.js to judge. Read only for a run whose console already shows a repeat, at most once per 15s.
import { stampLoopTrees } from "./assistant/loop-watch.js";
import { JobsPostRun } from "./jobs/post-run.js";
// THE RUN LEDGER (queue row 1265): the runs this panel POSTED, written synchronously at accept and released only on
// an answer about the run. Its whole job is that absence from the job store stops meaning free.
import { POST_HOLD_MS, RunLedger, isPendingRunId, ledgerEntryOf, pendingRunId, postHoldEntryOf } from "./jobs/run-ledger.js";

export { clarifyText, runRefusal, toolGlyph } from "./jobs/console-lines.js";
export { KEEP_JOBS, writeFileQueued } from "./jobs/persist.js";

// Which tree a turn is working in, normalised the way ownership is compared everywhere else (see agentPaths).
// Two readers: the busy-thread check (a run and a reply in two threads of one tree are still two agents editing
// the same files) and the leftover sweep's holder check below. The RUN'S OWN DIRECTORY decides (lib/job-trees.js
// `jobTreePath`): `cwd` is what this turn was handed, and a cwd inside `.worktrees/<name>` names that tree — never
// the checkout that contains it, which is what a mis-attached card carries in `ownerPath`. The owner is believed
// only when it is the tree a subdirectory belongs to.
const normTree = (p) => (p ? String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : null);

// The key a tree's parent record is stored under: its six-hex tag when it has one (the only part of a tree's name
// the panel's own rename keeps — lib/tree-names.js), else its normalised path. Same file for both, so a lookup can
// never be "recorded under one spelling and asked for under another".
const treeParentKey = (tree, branch) => {
  const tag = tagOf(branch) || tagOf(tree);
  if (tag) return `tag:${tag}`;
  const p = normTree(tree);
  return p ? `tree:${p}` : null;
};

// A ref that names a BRANCH, or null. A sha (a tree cut from a detached HEAD) is not a branch a tree could land on or
// merge into, and an object is not a name at all: `String(record)` is how a brief once said "cut from `[object Object]`".
const branchNameOf = (ref) => {
  const s = typeof ref === "string" ? ref.trim() : "";
  return s && !/^[0-9a-f]{7,40}$/i.test(s) ? s : null;
};

// A name a round handed the cut (lib/stage-tree-name.js): the directory and the branch are the ROUND's, decided by
// one pure function and stored on the round - nothing here draws a tag. Both halves must be a name git accepts and a
// person can read, and the directory must be ONE directory under `.worktrees`: a name is never a path, so a `..` or a
// separator in it is refused rather than joined.
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const namedTree = (name) => {
  const dir = String(name && name.dir ? name.dir : "").trim();
  const branch = String(name && name.branch ? name.branch : "").trim() || (dir ? `wtgui/${dir}` : "");
  if (!dir || dir.includes("..") || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(dir)) return null;
  if (branch.includes("..") || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) return null;
  return { dir, branch };
};

// One git question, and null instead of a throw: every use here is advisory (a paragraph, a record), so a missing
// git or a directory that is not a checkout must cost the answer, not the run.
const gitOut = async (cwd, args, timeout = 20_000) => {
  try {
    const { stdout } = await panelChildren.exec("panel", "git", ["-C", cwd, ...args], { timeout, kind: "git", maxBuffer: 1024 * 1024 });
    return String(stdout || "").split(String.fromCharCode(13) + String.fromCharCode(10)).join(String.fromCharCode(10)).trim();
  } catch {
    return null;
  }
};

// Does any remote of this checkout already carry `branch`? A name that exists only on the remote is invisible to
// `git rev-parse refs/heads/<branch>`, and `git worktree add -b` will happily make a LOCAL branch with the same
// name, after which the board's PR lookup (which matches by branch name) hands the new tree the remote's old PR.
// This is the read that makes a cut take a fresh tag instead (measured: a tree cut onto a closed PR's head read
// that PR's number on a live row).
const branchOnRemote = async (cwd, branch) => {
  const out = await gitOut(cwd, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"]);
  if (out === null) return false; // a read that failed is not evidence of a branch
  const suffix = `/${branch}`;
  return out.split(String.fromCharCode(10)).some((line) => line.trim().endsWith(suffix));
};
// Every LIVE job standing in one tree. The board digest already lists each live run with its thread and its
// tree; this is the same fact as a lookup, so a spawn can be refused where it would start instead of being
// found out afterwards. `treeOfJob` answers with the run's own directory, so a mis-attached card whose owner is a
// parent checkout is not counted as an agent in that checkout. A path key, like every other ownership comparison.
export function treeOfJob(j) {
  if (!j) return null;
  return normTree(jobTreePath(j));
}

export function liveJobsInTree(jobs = [], tree, { exceptId = null } = {}) {
  const want = normTree(tree);
  if (!want) return [];
  return (jobs || []).filter((j) => j && isLiveJobStatus(j.status) && j.id !== exceptId && treeOfJob(j) === want);
}

// What a card whose run the gateway has forgotten can still point at: the tree the turn worked in, and the PR its
// branch has. Only the manual press asks for these (the boot reconcile does not look them up for every card), and
// nothing is invented here — a line is written only for what the caller actually found. The tree path is plain text
// a reader can copy; the PR is its URL, the one form of a pointer the console renders as a link.
export function runGonePointerLines(pointers) {
  if (!pointers || typeof pointers !== "object") return [];
  const branch = String(pointers.branch || "").trim();
  const worktree = String(pointers.worktree || "").trim();
  const pr = pointers.pr && pointers.pr.number ? pointers.pr : null;
  const out = [];
  if (worktree || branch) {
    const where = worktree ? `the tree this turn worked in is still there: ${worktree}` : "this turn ran in the project checkout itself";
    out.push({ kind: "result", text: `${where}${branch ? ` · branch ${branch}` : ""} — losing the run lost nothing on disk` });
  }
  if (pr) {
    const state = pr.state ? ` (${pr.state})` : "";
    const title = pr.title ? ` “${String(pr.title).slice(0, 120)}”` : "";
    out.push({ kind: "result", text: `PR #${pr.number}${state}${title}${pr.url ? ` — ${pr.url}` : ""}` });
  } else if (branch) {
    out.push({ kind: "result", text: `the panel knows no PR for ${branch} — the branch itself is where the work would be` });
  }
  return out;
}

// ---- the waits that belong to a person ---------------------------------------------------------------
// A run parks for a human in exactly two shapes: the `clarify` tool's question (with the options the tool
// offered) and an approval (a flagged command, with the choices the host allows). Both live on the job
// record and both are answered by ONE control call. The panel shows them on a second surface too — the
// Matrix room the bridge already talks in — so this enumeration lives here, once, beside the label table
// and the destructive test: a room message that offered a different choice, or a different word for one,
// would be a second answer to "what does A mean".
export const APPROVAL_CHOICE_LABEL = { once: "Allow once", session: "Allow for this session", always: "Always allow", deny: "Deny" };

// The alphabet a room reply is read from. Ten is more than any prompt the tool poses and keeps a reply one
// character, which is what makes "B" unambiguous in a chat window.
export const WAIT_LETTERS = "ABCDEFGHIJ";

// The clarify tool marks its best option by suffixing the label; the card draws that as a chip. The room
// message says it in words, so an option reads the same in both places without a second label table. The
// definition itself lives in lib/clarify-shape.js, beside the shape check that also has to read it.

// What a person should be asked TWICE about. Two vocabularies on purpose: an approval is judged by the
// command it would run, a clarify option by its own words — a question that OFFERS "delete the branch" next
// to "keep it" must not make "keep it" destructive as well.
const DESTRUCTIVE_COMMAND = [
  /\brm\s+/i,
  /\brmdir\b/i,
  /\bdel\s+\/[fsq]/i,
  /\bremove-item\b/i,
  /\bformat\s+[a-z]:/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bgit\s+branch\s+-D\b/,
  /\bgit\s+push\b[^\n]*--force\b/i,
  /\bgit\s+worktree\s+remove\b[^\n]*--force\b/i,
  /\b(?:drop|truncate)\s+(?:table|database|schema)\b/i,
  /\bdelete\s+from\b/i,
  /\b(?:shutdown|reboot)\b/i,
  /\btaskkill\b/i,
  /\bkill\s+-9\b/i,
];
const DESTRUCTIVE_OPTION = /\b(delete|remove|drop|discard|overwrite|wipe|truncate|destroy|purge)\b/i;

// A heuristic, and only ever used to ASK A SECOND TIME: it can cost a confirmation it did not need, never
// an action it should have stopped.
export function isDestructiveAsk(text) {
  const t = String(text == null ? "" : text);
  if (!t.trim()) return false;
  return DESTRUCTIVE_COMMAND.some((re) => re.test(t)) || DESTRUCTIVE_OPTION.test(t);
}

// The tree a question's relative file targets belong to: the asking turn's own cwd, else the tree it was cut into.
// Written onto the question record when the prompt arrives, so the CARD can carry it back with the click instead of
// the route guessing a root (lib/open-url.js `resolveFileTarget` refuses a relative target with no base). Slashed, as
// the store keeps every path; null when the run is homeless - the card then draws no anchor and says why.
export function questionBaseFor(job) {
  const j = job || {};
  const raw = String(j.cwd || j.worktreePath || "").trim().replace(/\\/g, "/");
  return raw.startsWith("/") || /^[A-Za-z]:\//.test(raw) || raw.startsWith("//") ? raw : null;
}

// One job -> the waits on it, as the room message needs them: a stable key (so a repaint cannot send a second
// copy), the request id the control call needs, the prompt, and the lettered options. `value` is what the
// control call posts — the clarify tool's label verbatim, an approval's choice key — and `label` is what a
// person reads.
export function waitsOf(job) {
  const j = job || {};
  const id = String(j.id || "");
  const title = String(j.title || j.label || j.thread || id).trim();
  const where = String(j.branch || j.worktree || j.cwd || "").trim();
  const out = [];
  if (j.question) {
    const q = j.question || {};
    const labels = (Array.isArray(q.choices) ? q.choices : []).map((c) => String(c)).filter((c) => c.trim());
    // A question that offered NO choices but ended in a numbered list was still asking a multiple choice. The card's
    // seam stores the lift on `q.lifted`; an older record (or a job handed straight to this function by a test) is
    // read here, through the same module, so the room and the card cannot offer two different option sets. A card
    // that passed real choices is never second-guessed, and a multi-select question keeps its free-text shape.
    const promptText = String(q.question || "");
    const lifted =
      labels.length || q.multiSelect
        ? null
        : q.lifted && Array.isArray(q.lifted.options) && q.lifted.options.length
          ? q.lifted
          : numberedChoices(promptText);
    out.push({
      // The question's own key when the job record carries one (`j.question.key`, written when the
      // prompt arrived): a re-ask updates that record in place, so the room's message — which is keyed
      // by this and never re-sent — stays ONE message for ONE question.
      key: q.key || `clarify:${id}:${q.requestId || q.at || ""}`,
      kind: "clarify",
      jobId: id,
      thread: j.thread || null,
      requestId: q.requestId || null,
      title: title || "a parked question",
      where,
      // The list is the option set, so the prompt is the text in front of it: the room must not print the numbered
      // steps as a paragraph beside the lettered buttons that carry the same words.
      prompt: lifted ? String(lifted.head || promptText) : promptText,
      multiSelect: Boolean(q.multiSelect) && !lifted,
      at: q.at || null,
      deadline: Number(q.deadline) || null,
      // How many times the panel has asked the reader again about this prompt (`Jobs.reaskQuestion`).
      reasks: Number(q.reasks) || 0,
      choices: labels.length
        ? labels.map((label, i) => {
            const m = RECOMMENDED_TAIL.exec(label);
            return {
              letter: WAIT_LETTERS[i] || "",
              value: label,
              label: m ? `${m[1]} — recommended` : label,
              destructive: isDestructiveAsk(label),
            };
          })
        : // The run's own words, lettered and posted verbatim: a press sends exactly the sentence the question
          // offered, which is what the card's button (or the room's letter) would have sent anyway.
          lifted
          ? lifted.options.map((label, i) => ({
              letter: (Array.isArray(lifted.letters) && lifted.letters[i]) || WAIT_LETTERS[i] || "",
              value: label,
              label,
              destructive: isDestructiveAsk(label),
            }))
          : [],
    });
  }
  if (j.approval) {
    const a = j.approval || {};
    const keys = (Array.isArray(a.choices) && a.choices.length ? a.choices : ["once", "deny"]).map((c) => String(c));
    const harms = isDestructiveAsk(a.command);
    out.push({
      key: `approval:${id}:${a.requestId || a.at || ""}`,
      kind: "approval",
      jobId: id,
      thread: j.thread || null,
      requestId: a.requestId || null,
      title: title || "a parked approval",
      where,
      prompt: String(a.command || ""),
      multiSelect: false,
      at: a.at || null,
      deadline: Number(a.deadline) || null,
      choices: keys.map((value, i) => ({
        letter: WAIT_LETTERS[i] || "",
        value,
        label: APPROVAL_CHOICE_LABEL[value] || value,
        // Denying never runs the command, so it is never the destructive side of the box.
        destructive: harms && value !== "deny",
      })),
    });
  }
  return out;
}

// ---- registry ------------------------------------------------------------------------

// ---- the run's event stream -------------------------------------------------------------------------
// One SSE frame -> its payload, or null for a frame that carries none. The gateway stamps every frame
// with `id: <seq>` and repeats that number as `seq` in the JSON; the id is what a reconnecting subscriber
// hands back as `Last-Event-ID`, so a reconnect asks for exactly what it missed instead of replaying the
// run from zero. Comment frames (`: open`, `: keepalive`, `: stream closed`) are the gateway's liveness
// marks, not events, and must never reach the transcript.
function frameEvent(frame) {
  let seq = null;
  let data = "";
  for (const raw of String(frame || "").split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("id:")) {
      const n = Number(line.slice(3).trim());
      if (Number.isInteger(n) && n >= 0) seq = n;
    } else if (line.startsWith("data:")) {
      data += (data ? "\n" : "") + line.slice(5).trim();
    }
  }
  if (!data) return null;
  let evt;
  try {
    evt = JSON.parse(data);
  } catch {
    return null; // a cut frame is not an event: the next blank line carries the rest
  }
  if (!evt || typeof evt !== "object") return null;
  if (seq !== null && !Number.isInteger(evt.seq)) evt.seq = seq;
  return evt;
}

// The id a run's OWN approval is known by in the permission history: the gateway's `prompt_id` when the request
// names one, otherwise the run plus the instant the gateway started waiting. Both halves of that fallback survive
// the stream replay that re-delivers one `approval.request` on every reconnect, which is what makes a replayed
// request ONE record; an arrival stamp would invent a second request, and a second row for one question is a lie
// about how many people were asked.
export function approvalHistoryKey(job = {}, approval = {}) {
  const named = String(approval.requestId || "").trim();
  if (named) return named;
  const started = Date.parse(String(approval.at || ""));
  const from = Number.isFinite(started) && started > 0 ? String(started) : String(approval.at || "").trim();
  return `run:${String(job.runId || job.id || "unknown")}:${from || "parked"}`;
}

// ---- WHAT THE SPEND STORE IS ALLOWED TO KEEP (queue row 1334) ----------------------------------------------
//
// `state/session-spend.json` is written one entry per settled session (queue row 1331) and nothing ever removed an
// entry, so every card that was closed, renamed or deleted left its rows in the live state directory for ever. Nothing
// read them wrongly - the row read serves a card its own records - so this was growth, not corruption. What the sweep
// below must never do is lose an entry that is still the only record of a session's cost, so the rule is deliberately
// generous and the write is careful about WHEN it happens:
//
//   KEEP every entry whose card is still open in the queue (any state but `done`), however old the entry itself is.
//   KEEP the entries of a card that closed inside the retention window, so a reader can still answer what that card
//     cost after the fact.
//   KEEP an entry the sweep cannot date at all: the store is the only record of spend for sessions that have been
//     cleaned up already, and an entry nothing can date is not evidence that it is old.
//   DROP the rest, and only the rest.
//
// The queue is the authority on which cards are open, and it lives beside the job store: state/assistants/<id>/
// queue.json, one file per assistant, with a card named `<assistant>:<row id>` because a row id is per assistant. A
// card the queue no longer names - its row aged out of the queue's own cap, or its assistant is gone - is dated by the
// entry's own `at`, which is when that session settled, which is when the card closed.
export const SESSION_SPEND_RETENTION_DAYS = 30;

/**
 * Where one recorded session's spend stands against the retention rule.
 *
 * `open`    the card is still in its queue in a state other than done: kept, whatever the entry's own age.
 * `recent`  the card closed inside the window: kept, so what the card cost is still answerable.
 * `undated` neither the card nor the entry carries a date this sweep can read: kept, because an entry it cannot date
 *           is not evidence of age, and dropping it would lose the only record of that session's spend.
 * `old`     the card closed before the window: the one verdict that drops.
 */
export function sessionSpendVerdict(entry, card, { now = Date.now(), windowDays = SESSION_SPEND_RETENTION_DAYS } = {}) {
  if (card && String(card.state || "") !== "done") return "open";
  const closed = Date.parse(String((card && card.doneAt) || "")) || Date.parse(String((entry && entry.at) || ""));
  if (!Number.isFinite(closed) || closed <= 0) return "undated";
  const window = Math.max(0, Number(windowDays) || 0) * 86_400_000;
  return Number(now) - closed <= window ? "recent" : "old";
}

export class Jobs extends JobsPostRun {  constructor({ config = {}, onEvent = () => {}, onLog = log, clarifyWindow = null, clarifyShape = false, approvalWindow = null, children = panelChildren, probeTimeoutMs = PROBE_TIMEOUT_MS, runStatusRetry = null, onStageSettled = null, onTurnSettled = null, onApproval = null, registerApproval = null, retireApproval = null } = {}) {
    super();
    this.config = config;
    // The gateway probe's own budget, in ms. An option so a test can spend it in 150ms rather than 4s;
    // production always takes PROBE_TIMEOUT_MS.
    this.probeTimeoutMs = Number(probeTimeoutMs) > 0 ? Number(probeTimeoutMs) : PROBE_TIMEOUT_MS;
    // THE BOUNDED RE-READ OF A RUN'S STATUS, when a stream ends without a terminal event (queue row KEY-741984):
    // six reads about half a minute apart in production, and an option for the same reason as the probe budget -
    // a test that must prove "every read was refused" cannot spend the real fifteen seconds of waiting five times.
    this.runStatusRetry = normaliseRunStatusRetry(runStatusRetry || {});
    this.onEvent = onEvent;
    this.onLog = onLog;
    // What the panel does the INSTANT an approval a RUN is parked on appears or settles. It exists because the
    // permission history (lib/permissions-history.js) is the one record every surface reads, and a run's approval
    // reaches the panel through the RUN's own stream - never through the CLI approval transport (lib/approvals.js),
    // which is the only door that used to write that record. Measured 2026-11-26: the console counted down "6m left"
    // on a live approval while the header's Permissions popup said "No permission request has reached this panel yet".
    // server.js points this at lib/run-permissions.js; a bare Jobs (a test, a tool) passes none and records nothing.
    this.onApproval = typeof onApproval === "function" ? onApproval : null;
    // The approval TRANSPORT's own record of a request this panel never saw arrive (lib/approvals.js `present`,
    // called with the registration opts). server.js points these at `approvals.present` / `approvals.retire`; a
    // bare Jobs (a test, a tool) has neither, and then a rebuilt approval is the card's alone, which is what every
    // build before this option did. Their one job is that the asker's re-ask (`GET /api/approvals/<prompt id>`)
    // answers `pending` instead of `unknown` after a restart, so the request is answerable rather than an orphan.
    this.registerApproval = typeof registerApproval === "function" ? registerApproval : null;
    this.retireApproval = typeof retireApproval === "function" ? retireApproval : null;
    // What the panel does the INSTANT a stage's run settles: server.js points this at the pipeline-awaiting sweep, so
    // the row is advanced by the run's own end rather than by the next minute ticker. A hold that waited for the clock
    // measured 52.2 s of lag on a nine-minute stage (docs/reviews/ping-pong-round-6-2026-11-08.html) — most of a
    // short stage, and a row that reads `running` while nothing is running. Absent in a bare Jobs (a test, a tool):
    // then the settle is only stamped, and the ticker and the driver's fallback own the advance as they always did.
    this.onStageSettled = typeof onStageSettled === "function" ? onStageSettled : null;
    // What the panel does the INSTANT any run settles, stage or not: server.js points this at the wave driver, so a
    // wave whose card just finished is advanced by that run's own end rather than by a second poller. It is the same
    // door as `onStageSettled` and for the same reason - a clock that watches only some settles either lags or is a
    // second opinion. Absent in a bare Jobs: a settle is only recorded, exactly as before the option existed.
    this.onTurnSettled = typeof onTurnSettled === "function" ? onTurnSettled : null;
    // The child supervisor (lib/child-tree.js). A job owns the scope `job:<id>`: whatever a helper started
    // for that turn is killed with its tree when the turn settles, so nothing a run spawned outlives it.
    this.children = children;
    // The gateway's clarify window, as a getter: an API run's `clarify.request` carries no `timeout_s`
    // (the gateway only fills it for a local viewer), so the countdown is measured against this.
    this.clarifyWindow = clarifyWindow;
    // THE SHAPE GATE, off unless the panel asks for it. The composition root (server.js) owns a live gateway the
    // bounce can be delivered to; a bare Jobs in a test has no run behind a prompt it can answer, and every card a
    // test raises through `consume` is a fixture rather than an agent's ask. Opt in, never guess.
    this.clarifyShape = clarifyShape === true;
    // …and the same for the approval window, which the gateway reads from `approvals.timeout` in the config
    // file the panel already reads for the Settings screen. A parked approval has a deadline, and a card that
    // does not know it is a card that keeps offering a decision the gateway has already made.
    this.approvalWindow = approvalWindow;
    this.jobs = new Map();
    // THE WRITE COUNTER the queue sweep's reuse signal reads (lib/assistant/queue-ops.js
    // `sweepSignals`): bumped by every funnel that tells the world a card moved - `emit`/`emitJobs`
    // (every status, endedAt, finalMessage and list change on every path checked), the console-line
    // changes (`push` and `resetRunStream`, the two writers of `j.lines` and therefore of the
    // summary's `lastLine` - `flushText` only emits what `push` already changed), and every card
    // added or removed. A mutation that bumps none of those is a mutation no surface hears about
    // either. The sweep reuses its last job/row snapshot only while this number stands still; a
    // store that cannot report one (a test's fake) answers null and is never reused.
    this.revision = 0;
    // Questions whose answer is being POSTed right now, by job id. An answer is a round trip to the
    // gateway (control context, then the clarify route), and while it is open the question still sits
    // on the record - so the sentry's hourly re-ask can land in that window and re-publish a question
    // the reader has already answered. The entry is written before the first await and removed in a
    // `finally`, so a failed answer whose question stays open can still be re-asked later.
    this.questionAnswers = new Map();
    // …and the same single flight for an approval. A permission box can be open on the board card and on the
    // pinned copy of the same turn, and the second press used to spend a second POST: the gateway answered the
    // first 200 and the second `409 approval_not_pending`, and that verdict wrote "not answered here" over the
    // decision the reader had just taken. The entry is per job and names the request it is answering, so a
    // different prompt on the same turn is not held by it.
    this.approvalAnswers = new Map();
    // Every ask the panel has made of the gateway to STOP a run it gave up on, with the answer. Kept because
    // the failure this exists for was silent: a card read interrupted while the gateway went on executing the
    // turn, and nothing anywhere said whether a stop had ever been sent.
    this.stopAttempts = [];
    this.api = apiConfig(config);
    if (!this.api.key) {
      const fromFile = readKeyFromEnvFile();
      if (fromFile) this.api.key = fromFile;
    }
    this.transport = { url: this.panelDoor().url, reachable: null, checkedAt: 0, capabilities: null, error: null, keyed: Boolean(this.api.key) };
    // What this gateway build can do with the `clarify` tool, learned from its own events: a
    // clarify.request proves the round trip works, the tool's "not available" refusal proves it does
    // not. See lib/clarify.js for why the answer is observed rather than configured.
    this.clarify = createClarifyCapability();
    // When the answer ROUTE was last probed, and the verdict it gave. Memoised because the probe is a
    // request to the gateway: once a build has answered, asking again every turn would be a request per
    // run for a fact that changes only when the build does (and `noteVersion` clears it when it does).
    this.clarifyProbeAt = 0;
    // The probe currently in flight, so a burst of runs shares it instead of asking the same question N times.
    this.clarifyProbePromise = null;
    this.maxRuntimeSeconds = Number(config.jobMaxRuntimeSeconds) || 3600;
    // WHEN THIS PROCESS STARTED, as one ISO stamp. Two rules read it: the long-run watchdog refuses to call a run
    // "long" when the last activity anyone recorded predates this process (the panel was not there to watch, so the
    // age is the panel's absence, not the run's length - queue row 1207), and /api/jobs serves it so a watchdog run
    // outside this process can make the same comparison.
    this.bootedAt = new Date().toISOString();
    // ---- the stall reaper and forced compaction: three settings, each with a default ----------------
    // A worker run that stops producing events used to keep its row `running` until the wall-clock cap
    // (`jobMaxRuntimeSeconds`, 7200 on this box): a #354 run died at that cap after two hours, and another job read
    // `running` for 45 minutes with no tree and no events. The assistant's OWN turn has a quiet watchdog
    // (lib/assistant.js `supervise()`: four quiet windows, a question exempt); nothing reaped a WORKER run.
    // These are the reader's numbers, in config.json, and every one of them has a default so a config that has
    // never heard of them behaves as the panel did before they existed.
    //   jobStallQuietMinutes     how long a live run's stream may say nothing before the quiet half is met (10)
    //   jobStallBudgetSeconds    the run budget used when a card names none of its own (1800, the spawn form's)
    //   jobCompactContextPercent the share of the context ceiling at which a thread is asked to compact (80)
    // The quiet window is floored at a minute: a sub-minute window would reap a run between two tool calls.
    this.stallQuietMs = Math.max(60_000, (Number(config.jobStallQuietMinutes) > 0 ? Number(config.jobStallQuietMinutes) : 10) * 60_000);
    // The STRANDED window (sweepStrandedRuns, below): how long a run whose CARD is waiting on a person may say
    // nothing while the gateway holds no matching control before the board calls it stranded rather than merely
    // quiet. It defaults to the quiet window - the same silence, read one step further - and `jobStrandedQuietMinutes`
    // is the reader's own knob for it. Never shorter than a minute, for the same reason the quiet window is not.
    const strandedMinutes = Number(config.jobStrandedQuietMinutes) > 0 ? Number(config.jobStrandedQuietMinutes) : this.stallQuietMs / 60_000;
    this.strandedMs = Math.max(60_000, strandedMinutes * 60_000);
    this.stallBudgetSeconds = Number(config.jobStallBudgetSeconds) > 0 ? Number(config.jobStallBudgetSeconds) : 1800;
    const compactPercent = Number(config.jobCompactContextPercent);
    this.compactPercent = Number.isFinite(compactPercent) ? Math.min(100, Math.max(50, compactPercent)) : 80;
    // The registry is persisted so a restart does not lose the fact that an agent ran in a
    // worktree (the row's agent chip is derived from it) and does not empty the Agents list.
    this.storePath = config.jobsFile || null;
    // Every clarify question this panel has asked, answered or not, kept across a restart (lib/clarify-history.js).
    // The job record forgets the question the instant it settles, so this is the only place the reader's history can
    // live. Beside the job store like `labels.json` and `thread-models.json`, and null in a bare Jobs (a test or a
    // tool) so nothing there writes the panel's own state folder.
    this.clarifyHistory = new ClarifyHistory({
      file: config.clarifyHistoryFile || (this.storePath ? path.join(path.dirname(this.storePath), "clarify-history.json") : null),
      log: this.onLog,
    });
    // Where a run's throwaway files belong. Resolved by lib/paths.js (server.js fills it), read here because every
    // spawn prompt states it: a comparison that lands in a worktree costs a branch, a directory and a board row, and
    // the scratch directory is the one place the panel can empty without asking anyone.
    this.scratchDir = config.scratchDir || null;
    // The panel's own copy of every model's per-million price, beside the job store (server.js fills the same
    // default). The readout needs it to price a session the gateway recorded no cost for; the path is held
    // here rather than read per render, so a snapshot stays a store read and a file stat.
    this.pricingPath = config.modelPricingFile || (this.storePath ? path.join(path.dirname(this.storePath), "model-prices.json") : null);
    // Session labels (the panel's own display names) live beside the job store: renaming must never
    // touch the Hermes thread id, which is how the thread is resumed.
    this.labelsPath = this.storePath ? path.join(path.dirname(this.storePath), "labels.json") : null;
    this.labels = this.loadLabels();
    // THE RUN LEDGER (queue row 1265), beside the job store and OWNED here: every run this panel posts leaves a
    // record before its card is written, so a card the store loses (a killed process inside the debounce, a store
    // file replaced by an older snapshot) cannot make a live run's tree read free. Read by the cut, by the SPAWN
    // pre-flight and by the boot that rebuilds the missing card, and released only on an answer about the run.
    this.runLedgerFile = config.runLedgerFile || (this.storePath ? path.join(path.dirname(this.storePath), "run-ledger.json") : null);
    this.runLedger = new RunLedger({ file: this.runLedgerFile, log: (m) => this.onLog(String(m)) });
    // WHAT EACH SESSION HAS ALREADY SPENT (queue row 1331), beside the job store and keyed by SESSION id: the figure a
    // settled turn's own record carries, tied to the card it ran for, so detaching a card's thread or pruning its
    // session rows cannot erase the spend. Read back by the queue read (lib/assistant/queue-ops.js), which serves it on
    // the row, and null in a bare Jobs (a test or a tool) so nothing there writes the panel's own state folder.
    this.sessionSpendFile = config.sessionSpendFile || (this.storePath ? statePaths({ jobsFile: this.storePath }).sessionSpendFile : null);
    this.sessionSpend = new SessionSpendStore({ file: this.sessionSpendFile, log: (m) => this.onLog(String(m)) });
    // The model a thread should run with next, chosen from the card. Beside the labels: a per-session preference that
    // is not part of the conversation's own record.
    this.modelsPath = this.storePath ? path.join(path.dirname(this.storePath), "thread-models.json") : null;
    this.threadModels = this.loadThreadModels();
    // The ceiling a card measures its context against. The model's own window is the real limit; this is the
    // reader saying "show me when this session passes 200K", so the gauge answers the question they asked.
    this.contextPath = this.storePath ? path.join(path.dirname(this.storePath), "thread-context.json") : null;
    this.threadContext = this.loadThreadContexts();
    // Which branch each tree was CUT FROM, written at the cut. Beside the job store for the same reason as the
    // labels: it is the panel's own bookkeeping about a tree, not part of the tree.
    this.parentsPath = config.branchParentsFile || (this.storePath ? path.join(path.dirname(this.storePath), "branch-parents.json") : null);
    this.treeParents = this.loadParents();
    // The project's configured TURNOVER BRANCH, read per cut. server.js wires this to the registry (the reader names
    // it in the project settings); a Jobs built by a test passes `turnoverBranch` to `create` instead. Null means no
    // project here declares one, so a cut starts where the checkout stands exactly as it always did.
    this.turnoverBranchFor = typeof config.turnoverBranchFor === "function" ? config.turnoverBranchFor : null;
    // The project's BASE-REF KIND, read per cut the same way and for the same reason: `local-turnover` is the third
    // kind (lib/turnover-base.js), and the answer has to be the live config, not a copy taken at boot.
    this.baseRefKindFor = typeof config.baseRefKindFor === "function" ? config.baseRefKindFor : null;
    // THE RUN'S TREE, READ BEFORE A REAP (queue row 1116): `({tree, since, now, job}) => {live: [{pid, name}],
    // fresh: {path, mtimeMs}}`. Injected only by a test or a drill that has to STATE the evidence instead of
    // arranging a live process and a fresh file; production leaves it null and the panel reads the tree itself.
    this.treeLivenessFor = typeof config.treeLivenessFor === "function" ? config.treeLivenessFor : null;
    // THE CHILD'S OWN PROBE (queue row 1636): `(pid, {now, child, tableAt}) => {pid, exists, name, commandLine, at}`.
    // Injected the same way and for the same reason as the tree read above - a test states the answer instead of
    // arranging a live process - and production leaves it null, where the panel probes the process table itself.
    this.childProbeFor = typeof config.childProbeFor === "function" ? config.childProbeFor : null;
    // WHAT THE REAPER DOES WITH AN ORPHAN IT HAS NAMED (queue row 1716): "leave" (the default) or "kill".
    //
    // "leave" is the default because the reaper did not spawn that process and cannot prove it belongs to no one: the
    // same command-line shape is a legitimate child of a live run in the same tree (a collision the panel permits and
    // flags) and, on this machine, the reader's own shell. What leaving costs is stated where it happens - on Windows
    // a process whose working directory is in the tree keeps that directory busy, so a re-cut may need a new tree (the
    // workaround row 1716's own run used). What it buys is the whole point of the row: the CARD is reaped, the row is
    // queued and the tree record is released, so nothing is held hostage by a process nobody can attribute.
    //
    // "kill" is the reader's choice, per panel config, for a board where a leftover lander must not outlive its run:
    // ONE `taskkill /T /F` on the pid (lib/child-tree.js `killTree`), which is irreversible and takes whatever that
    // pid started. It is refused while ANOTHER live run holds the same tree, because that run's child can be the one
    // the command line names.
    this.orphanPolicy = String(config.orphanPolicy || "leave").trim().toLowerCase() === "kill" ? "kill" : "leave";
    // THE KILL ITSELF, AS A SEAM (queue row 1716): `(pid, {child, job}) => {ok, how}`. Injected by a test so an
    // orphan case never runs `taskkill` against this machine's real process table; production leaves it null and the
    // panel kills through lib/child-tree.js `killTree`, the one path every other kill in this file uses.
    this.killPidFor = typeof config.killPidFor === "function" ? config.killPidFor : null;
    // Where a cut's question goes when no local turnover branch qualifies. Absent in a bare Jobs (a test, a tool):
    // then the refusal is the whole answer and nothing is raised, which is what those callers can act on anyway.
    this.askReader = null;
    // WHO a clarify card can be handed to, resolved by the composition root (server.js wires it to the Assistant's own
    // routing answer). Absent in a bare Jobs, and then a card is raised with no ownerAsk field and draws no control:
    // a panel with no roster has no owner to name, and inventing one would be a wake at the wrong door.
    this.clarifyOwnerFor = null;
    // The durable per-tree wait book (`TreeWaits`), injected by server.js. A Jobs built by a test simply has none,
    // and a settle then registers no stage timer because there is nowhere durable to keep it. `waitsRunning` is the
    // sweep's own "one pass at a time".
    this.treeWaits = null;
    this.waitsRunning = false;
    this.persistTimer = null;
    // THE DEBOUNCE'S OWN CLOCK AND RECORDS (queue row 1259). The window is `config.persistDebounceMs` when the file
    // names one and 700 ms otherwise: a proof that stops a process inside the window has to be inside it deliberately,
    // and a test cannot race 700 ms. The record of the write the store is holding, and of the last write and flush it
    // took, live in lib/jobs/persist.js beside the timer that owns them.
    this.persistDebounceMs = Number(config.persistDebounceMs) > 0 ? Number(config.persistDebounceMs) : null;
    this.pendingPersist = null;
    this.persistInFlight = 0;
    this.lastWrite = null;
    this.lastFlush = null;
    this.closed = false;
    this.load();
    // THE SPEND STORE IS SWEPT AS IT IS LOADED (queue row 1334). Once per boot, after the job store is in: the store is
    // the only record of what a session cost after that session is gone, so its retention is enforced here rather than
    // on the write path, and a sweep that cannot run is logged and costs the boot nothing else. This is also where a
    // truncated store is quarantined and resumed empty, so the first read of the run sees a usable file.
    try {
      this.sweepSessionSpend();
    } catch (e) {
      this.onLog(`session spend: the retention sweep failed (${String((e && e.message) || e).split("\n")[0]}) - nothing was dropped this boot`);
    }
    // THE UNATTACHED CARD'S ARCHIVE, READ ONCE AT BOOT AND THEN ON ITS OWN CLOCK (queue row 1620). The state it writes
    // (`releasedAt`, `archivedAt`) is derived from the record, the clock and a `stat` on the tree the record names, so
    // a restart re-derives it exactly - it is not a field the store has to have kept. Boot first, so the very first
    // `/api/jobs` a page reads already has the archived cards out of the list.
    try {
      this.sweepUnattachedArchive({ announce: false });
    } catch (e) {
      this.onLog(`unattached: the archive sweep failed at boot (${String((e && e.message) || e).split("\n")[0]}) - nothing was archived this boot`);
    }
    this.archiveSweep = setInterval(() => {
      try {
        this.sweepUnattachedArchive();
      } catch (e) {
        this.onLog(`unattached: the archive sweep failed (${String((e && e.message) || e).split("\n")[0]}) - the next pass asks again`);
      }
    }, ARCHIVE_SWEEP_MS);
    this.archiveSweep.unref?.();
    // A run's last event can arrive before Hermes has named its session, and a finished card gets no more events.
    // Sweep the cards that still have no name and repaint the ones a name has landed on.
    this.titleSweep = setInterval(() => this.sweepTitles(), 10_000);
    this.titleSweep.unref?.();
    // An approval's window closes on the gateway's clock, and the gateway tells nobody: it evicts the request
    // and the tool goes on with a denial. Sweeping here is what stops the panel advertising an answer nobody
    // can give any more; the click path carried the rest of it (see `answerGone`).
    this.approvalSweep = setInterval(() => this.sweepApprovals(), 5_000);
    this.approvalSweep.unref?.();
    // A card handed to an owner comes back to the reader on a stated cap, and the SERVER owns that return: the page
    // cannot put a card back, because a second copy of the card or a reload would then disagree with the record. The
    // same five second clock as the approval sweep, because it is the same kind of promise (lib/clarify-owner.js
    // `ownerAskSettle` is the whole decision).
    this.ownerSweep = setInterval(() => this.sweepOwnerAsks(), 5_000);
    this.ownerSweep.unref?.();
    // A clarify row can outlive the turn that asked it without any event saying so: the turn was trimmed by a
    // restart, a run raised two prompts and the job keeps only the last, or a clear took the job. The page reads
    // through this (routes/clarify-history.js resolves every open row against this job store), and this slow pass
    // is what makes the FILE agree, so a second reader or a re-ask does not see an "open" row nobody can answer.
    this.clarifySweep = setInterval(() => {
      try {
        this.clarifyHistory?.reconcile?.([...this.jobs.values()]);
      } catch {
        /* the next tick asks again; a store that cannot be written must not fail the sweep */
      }
    }, 30_000);
    this.clarifySweep.unref?.();
    // A window that closed is not the only way an approval stops being answerable: the gateway can resolve
    // the request on another surface, or replay an `approval.request` its buffer still holds after letting the
    // request go. Either way the card is drawn from an event, and the panel cannot tell from the event alone.
    // This reads the run's own `pending_controls` on a slow clock and marks the card answerable only when the
    // gateway still lists it; the page then draws no choices for one it cannot send.
    this.approvalReconcile = setInterval(() => {
      void this.reconcileApprovals();
    }, 5_000);
    this.approvalReconcile.unref?.();
  }

  // How long the gateway will wait for an approval answer, in seconds. The window is the gateway's
  // (`approvals.timeout`, read from the same config file the Settings screen edits and shown there), and it is
  // read per request, not once at boot, so a reader who changes it is answered with the new number.
  approvalWindowSeconds() {
    if (typeof this.approvalWindow === "function") {
      try {
        const raw = this.approvalWindow();
        const n = Number(raw && typeof raw === "object" ? raw.seconds : raw);
        if (Number.isFinite(n) && n >= 0) return n;
      } catch {
        /* an unreadable config is not a reason to offer a prompt with no deadline */
      }
    }
    return APPROVAL_WINDOW_DEFAULT;
  }

  // Every approval whose window has closed, off the board. This mirrors the gateway's own fail-closed rule:
  // `tools/approval_gateway_wait._poll_event` gives up at `approvals.timeout` and the command is denied with
  // "timed out without user response" — but that verdict is published to NOBODY, because `approval.responded`
  // is emitted only by `POST /v1/runs/{id}/approval` (api_server_runs.py). Measured on run_32e739f2: the 300 s
  // window closed at 12:00:48, the run status still read `waiting_for_approval` with the request attached nine
  // minutes later, and the reader's clicks were answered "Run has no pending approval" four times in a row.
  sweepApprovals(now = Date.now()) {
    let changed = 0;
    for (const j of this.jobs.values()) {
      const a = j.approval;
      const deadline = Number(a?.deadline);
      if (!a || !Number.isFinite(deadline) || now < deadline) continue;
      this.expireApproval(j, now, "expired");
      changed++;
    }
    return changed;
  }

  // The panel's approval record, reconciled against the run that owns it BEFORE a card is offered.
  // `sweepApprovals` above only knows this panel's clock; the gateway can let a request go without publishing
  // anything, so the card's `pending_controls` is the only answer to "do you still hold this?". A record the run
  // no longer holds is dropped here, which is what keeps a phantom box (buttons over a request that can no
  // longer be answered) off the next snapshot. The decision already recorded here is never overwritten: a
  // reconcile that finds the box gone is a fact about the BOX, not a verdict on what the reader did.
  //
  // `approval.request` is replayed from the run's buffer on every reconnect, so the event is not proof the
  // request is still there; `pending_controls` is. A card with buttons for a request the gateway has let go
  // spends a POST to be told approval_not_pending, and the transcript then reads as though the reader never
  // pressed. A failed read says nothing (the card keeps its choices); only a read that answered with no
  // approval control withdraws the card, and it does so without blaming the reader.
  async reconcileApprovals(now = Date.now(), ids = null) {
    const want = ids ? new Set([].concat(ids).filter(Boolean).map(String)) : null;
    let changed = 0;
    for (const j of this.jobs.values()) {
      if (want && !want.has(String(j.id))) continue;
      const a = j.approval;
      if (!a || a.gone || !j.runId) continue;
      if (a.checkedAt && now - a.checkedAt < 5_000) continue;
      a.checkedAt = now;
      const ctx = await this.controlContext(j);
      // The card can be answered, replaced or expired while the read was open.
      if (j.approval !== a) continue;
      // The run itself is gone: nothing on this board can answer the card any more, and keeping it is exactly
      // the phantom this pass exists to remove.
      if (ctx.gone) {
        a.gone = true;
        this.expireApproval(j, now, "withdrawn");
        changed++;
        continue;
      }
      if (!ctx.read) continue;
      const answerable = Boolean(ctx.pending);
      // THE GATEWAY'S OWN REQUEST ID, once it answers with one. This build's `approval.request` event names no
      // prompt, so the record can be true and answerable while `requestId` is still empty; the panel's card and the
      // approvals dock must name the id the answer route addresses (row 1253). The history key was frozen when the
      // record was written, so filling this in only adds the id the gateway needs - it never moves the record.
      let fresh = false;
      if (answerable && ctx.promptId && !String(a.requestId || "").trim()) {
        a.requestId = String(ctx.promptId);
        changed++;
        fresh = true;
      }
      if (a.answerable !== answerable) {
        a.answerable = answerable;
        if (answerable) fresh = true;
      }
      if (fresh) this.emit(j);
      if (!answerable) {
        a.gone = true;
        this.expireApproval(j, now, "withdrawn");
        changed++;
      }
    }
    return changed;
  }

  // The one way an unanswered approval leaves the board: what happened is recorded in `approvalDone` (with an
  // empty choice, so "denied" and "nobody answered" never read as the same thing), the console keeps a line,
  // and the box goes. `reason` is `expired` when this panel's clock reached the gateway's window, and
  // `withdrawn` when the gateway itself said it no longer holds the request.
  expireApproval(j, now = Date.now(), reason = "expired", { clicked = false } = {}) {
    const a = j.approval;
    if (!a) return false;
    const waited = Math.max(0, Math.round((now - (Date.parse(a.at || "") || now)) / 1000));
    // A decision already recorded here is not the card's to overwrite. The press that loses a race (a second
    // click, or an answer another surface sent first) used to write "not answered here" over "approved once",
    // which reads as though the reader never pressed. The box goes; the decision stands.
    const decided = String(j.approvalDone?.choice || "").trim();
    // Nobody decided. The record must say EXPIRED, at the instant the window closed (or the gateway let go), never
    // as the `deny` the gateway's fail-closed rule sends the waiting host: no person pressed that.
    if (!decided) {
      this.reportApproval(j, "expired", {
        why: reason === "withdrawn" ? "the gateway no longer holds it" : "timed out",
        at:
          reason === "withdrawn"
            ? new Date(now).toISOString()
            : Number(a.deadline) > 0
              ? new Date(Number(a.deadline)).toISOString()
              : new Date(now).toISOString(),
      });
    }
    j.approval = null;
    this.retireRegisteredApproval(j, a, { choice: "deny", why: `the approval ${reason}` });
    if (decided) {
      this.onLog(`run ${j.id}: approval ${reason} after ${waited}s (already decided here: ${decided})`);
      this.emit(j);
      return true;
    }
    j.approvalDone = {
      choice: "",
      command: a.command || "",
      at: new Date(now).toISOString(),
      // WHAT WAS ASKED OUTLIVES THE WAIT (row #286, and the same rule row #277 set for a question). `j.approval` is
      // about to be nulled, so this record is the only copy left on the job - and "not answered here" with no command
      // beside it tells a reader who came back late nothing about what the agent was asking to run, or which choices
      // the host had allowed when the window closed. The record carries all of it, plus when it was asked.
      choices: (Array.isArray(a.choices) ? a.choices : []).map(String),
      askedAt: a.at || null,
      // Nothing was decided here. The card shows this, and the assistant's `approval` rule stops seeing a job
      // parked on a person the moment the box is gone.
      expired: true,
      reason,
      // Did the reader press? A request that went away before the card was answered and one that lost the
      // race with the reader's own press are different events, and only the second may read as "answered".
      clicked: Boolean(clicked),
      waitedSeconds: waited,
    };
    this.push(j, {
      kind: "dim",
      text:
        reason === "withdrawn"
          ? clicked
            ? "⇢ the gateway no longer held that permission when the answer was sent (it expired, was answered on another surface, or was stopped) - nothing was decided here"
            : "⇢ the gateway no longer holds that approval (it expired, was answered on another surface, or was stopped) - nothing was decided here"
          : `⇢ no answer within the gateway's ${a.timeoutSeconds || APPROVAL_WINDOW_DEFAULT}s window — the gateway denied it and the agent carried on`,
    });
    this.onLog(`run ${j.id}: approval ${reason} after ${waited}s (${clicked ? "the reader's answer lost the race" : "no answer"})`);
    this.emit(j);
    return true;
  }

  // The gateway's own verdict that it no longer holds the request — `approval_not_pending` after its window
  // closed, or `approval_not_active` once the approval session is gone. Nothing was decided here either way, and
  // the same handling serves the first post and the self-heal retry. `clicked` is true on both because this is
  // only reached from a press: the record then says the reader did answer, not that nobody did.
  approvalGone(j, code, { clicked = true } = {}) {
    this.expireApproval(j, Date.now(), "withdrawn", { clicked });
    return {
      ok: false,
      gone: true,
      code,
      error: clicked
        ? `the gateway no longer held this permission when your answer was sent (${code}) - nothing was decided here`
        : `the gateway no longer holds this approval (${code}) - it had expired, was answered on another surface, or was stopped, so nothing was decided here`,
    };
  }

  // The session's own name, as Hermes writes it, can land after the run's last event. Anything still showing a
  // nameless card is asked again here; `summary()` reads the name from the store on every emit.
  sweepTitles() {
    for (const j of this.jobs.values()) {
      if (j.named) continue;
      const info = this.sessionInfoFor(j.thread);
      if (info.title) {
        j.named = true;
        this.emit(j);
      }
    }
  }

  // ---- gateway reachability ------------------------------------------------------------
  // The headers ONE door's request carries: the JSON content type and, when that door has a key, its bearer
  // token. Every request in this class comes through here, so a request never names a key source of its own.
  headersOf(door, extra = {}) {
    const h = { "Content-Type": "application/json", ...extra };
    if (door && door.key) h.Authorization = `Bearer ${door.key}`;
    return h;
  }

  // The panel's own headers: the same shape `headersFor` writes, asked of the panel's own door (no run behind the
  // request), so the key comes from ONE place whether a run or the panel is sending.
  headers(extra = {}) {
    return this.headersOf(this.panelDoor(), extra);
  }

  /**
   * THE DOOR ONE RUN'S REQUESTS GO TO (queue row 1027): the profile base the run was accepted on, and that
   * profile's key read NOW - never a copy. A job with no gateway record (a card restored from before this field, a
   * test's bare record) answers the panel's own listener and key, which is the behaviour every door had before.
   */
  doorFor(j) {
    return jobDoor(j && j.gateway, this.api);
  }

  /** THE PANEL'S OWN DOOR (queue row 1029): no run behind the request, so the listener base and the panel's key. */
  panelDoor() {
    return panelDoor(this.api);
  }

  /** The headers for one run's request: this job's door behind the same shape every other request uses. */
  headersFor(j, extra = {}) {
    return this.headersOf(this.doorFor(j), extra);
  }

  // Cheapest possible answer to "can this panel run anything right now?" — the settings surface and
  // the spawn route both ask before promising a job.
  //
  // A TIMEOUT is retried once, because it is the one failure that is not a verdict about the gateway:
  // a 4-second abort says the probe did not get its answer, and a second request is far cheaper than
  // refusing a spawn on it. Measured on this board: spawns were refused with "the gateway is not
  // usable" while /v1/capabilities answered 200 in 4-14 ms from the same host. A refusal (a status
  // code) and a transport error ARE answers, so they are kept as they came and never retried.
  async probe({ fresh = false, door = null } = {}) {
    const now = Date.now();
    // WHICH DOOR (queue row 1029): no `door` is the panel's own probe - the spawn gate's question about the listener,
    // cached for the whole panel. A `door` is ONE RUN's door, asked without touching the panel's cached verdict: a
    // profile's answer is not the listener's answer, and writing it into `this.transport` would make the settings
    // surface report a profile's reachability as the panel's.
    const panel = !door;
    const d = door || this.panelDoor();
    // A cached verdict describes the BUILD, so it stands for 15s - except a timeout, which describes one
    // request: the next caller probes again rather than inheriting "no answer" as a fact about the gateway.
    if (panel && !fresh && this.transport.checkedAt && now - this.transport.checkedAt < 15_000 && !this.transport.timedOut) return this.transport;
    if (!d.key) {
      const record = {
        ...(panel ? this.transport : {}),
        url: d.url,
        reachable: false,
        checkedAt: now,
        keyed: false,
        status: null,
        timedOut: false,
        error: "no API_SERVER_KEY (add it to the Hermes .env, or apiServer.key in config.json)",
      };
      if (panel) this.transport = record;
      return record;
    }
    const first = await this.readCapabilities(d);
    if (!first.timedOut) {
      const record = { ...first, attempts: 1 };
      if (panel) this.transport = { ...this.transport, ...record };
      return panel ? this.transport : record;
    }
    this.onLog?.(`gateway probe at ${d.url} timed out after ${this.probeTimeoutMs}ms - retrying once`);
    const second = await this.readCapabilities(d);
    const record = { ...second, attempts: 2 };
    if (panel) this.transport = { ...this.transport, ...record };
    return panel ? this.transport : record;
  }

  // One request to /v1/capabilities and the record it earns. `timedOut` is its own field: the abort means
  // "no answer inside the budget", which is not the same fact as a refusal (a status code) or a dead
  // connection (a transport error) - lib/gateway-refusal.js words the three differently, so a timeout is
  // never reported as "the gateway is not usable".
  async readCapabilities(door = null) {
    const d = door || this.panelDoor();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.probeTimeoutMs);
    try {
      const res = await fetch(`${d.url}/v1/capabilities`, { headers: this.headersOf(d), signal: ctrl.signal });
      if (!res.ok) {
        return { url: d.url, profile: d.profile, reachable: false, checkedAt: Date.now(), keyed: true, status: res.status, timedOut: false, timeoutMs: this.probeTimeoutMs, error: `HTTP ${res.status}` };
      }
      const caps = await res.json();
      const features = caps.features || {};
      // A different gateway version is a different build, so a refusal observed on the old one is
      // not evidence about this one — the record clears and is re-learned from the next run's events.
      this.clarify.noteVersion(caps.version);
      return {
        url: d.url,
        profile: d.profile,
        reachable: true,
        checkedAt: Date.now(),
        keyed: true,
        status: 200,
        timedOut: false,
        timeoutMs: this.probeTimeoutMs,
        error: null,
        capabilities: {
          runs: Boolean(features.run_submission),
          events: Boolean(features.run_events_sse),
          steer: Boolean(features.run_steer),
          stop: Boolean(features.run_stop),
          approval: Boolean(features.run_approval_response),
          modelOptions: Boolean(features.model_options),
          // The local gateway patch adds these. A stock gateway ignores the fields silently, so the
          // panel says which of them this run will actually honour.
          runCwd: Boolean(features.run_cwd),
          runBudget: Boolean(features.run_budget),
          maxTurns: Boolean(features.max_turns),
          // The local patch's compaction control (docs/hermes-runs-api-knobs.diff's family): a live run may be
          // asked to compact its session NOW, instead of waiting for the gateway's own preflight threshold. A
          // stock gateway answers nothing here, and the panel records the ask as unsupported rather than
          // pretending a compaction happened.
          runCompact: Boolean(features.run_compact),
          version: caps.version || null,
          // true/false only once a run has proved it either way; null means "not observed yet" and
          // the panel behaves exactly as it did before this check existed. See lib/clarify.js.
          clarify: this.clarify.state().available,
        },
      };
    } catch (e) {
      const timedOut = Boolean(ctrl.signal.aborted) || e?.name === "AbortError";
      return {
        url: d.url,
        profile: d.profile,
        reachable: false,
        checkedAt: Date.now(),
        keyed: true,
        status: null,
        timedOut,
        timeoutMs: this.probeTimeoutMs,
        error: timedOut ? `no answer within ${this.probeTimeoutMs}ms` : transportErrorText(e),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  transportInfo() {
    // `clarify` rides beside the capabilities probe: true/false once a run has proved it, null while
    // nothing has been observed. The settings surface and /api/state read this, so a reader can tell
    // "the build cannot ask" from "no question has come up yet" without reading the source.
    return { ...this.transport, clarify: this.clarify?.state?.() || null };
  }

  /**
   * THE LIST READ'S TRANSPORT (queue row 1583). `GET /api/jobs` used to answer `await this.probe()`, so the one read a
   * manager and every assistant wake on carried the gateway's own round trip before its list could be sent. MEASURED on
   * this host against a gateway that answered `/v1/capabilities` in 1000 ms: the first read after a boot took 1050 ms
   * while the list itself was 12 ms, and the panel logged `slow request: GET /api/jobs took 1017ms`. That is the shape
   * a reader sees at the worst possible instant - a bounce is exactly when the gateway is busy coming up and exactly
   * when the manager asks this route.
   *
   * A LIST OF CARDS DOES NOT NEED A HEALTH CHECK TO BE ANSWERED. So the read is answered with the record the store
   * already holds and the probe is asked OFF the request's turn (`probing` says a refresh is running, so a surface that
   * shows the gateway's verdict can say it is being checked instead of presenting an old one as current). The probe
   * still runs, on its own 15 s window and once at a time: a burst of polls (the queue pane reads this every 5 s) must
   * not stack a fetch per poll, and the record is refreshed by the same budget it always had.
   */
  transportForRead({ now = Date.now(), maxAgeMs = 15_000 } = {}) {
    const t = this.transport || {};
    const fresh = Boolean(t.checkedAt) && now - Number(t.checkedAt) < maxAgeMs && !t.timedOut;
    if (!fresh && !this.probeInFlight) {
      this.probeInFlight = this.probe()
        .catch(() => null)
        .finally(() => {
          this.probeInFlight = null;
        });
    }
    return { transport: this.transportInfo(), probing: !fresh };
  }

  // ---- the clarify route, proved rather than assumed ----------------------------------------------
  // `probe()` above reads /v1/capabilities, and that is a HINT: a build can carry the answer route
  // without advertising it. The box this panel was measured on does exactly that — the installed build
  // answers `POST /v1/runs/{id}/clarify` with `run_not_found` for an id that does not exist, and its
  // capabilities object names no clarify feature at all (docs/clarify-over-the-runs-api.md has the
  // transcript). So the panel asks the ROUTE, once per build, with a run id it made up.
  //
  // It runs before a run's body is composed, because the verdict changes what that body SAYS: a build
  // that can deliver a question is told to call the tool and stay parked; one that cannot is told to
  // ask in prose and end the turn; an unknown build is told nothing. Memoised per gateway version —
  // a probe per turn would be a request per run for a fact only a restart changes.
  async proveClarifyRoute({ fresh = false, door = null } = {}) {
    const now = Date.now();
    const st = this.clarify?.state?.() || {};
    // The memo is the RECORD, not a separate key: a verdict this recent is the answer, and a build
    // change clears the record (`noteVersion`), which is what makes the next run probe again. Keying
    // it on the version string alone missed the first probe of a process, because the version is not
    // known until the capabilities read has happened.
    const settled = st.route === true || st.route === false;
    if (!fresh && settled && this.clarifyProbeAt && now - this.clarifyProbeAt < CLARIFY_PROBE_MS) return st;
    // The door this probe asks (queue row 1029): the run's own base when the caller has one, else the panel's. The
    // route is a property of the BUILD, but the request still has to be addressed and keyed like every other, which
    // is what the resolver answers.
    const d = door || this.panelDoor();
    if (!d?.url || !d?.key) return this.clarify.state();
    // One probe in flight at a time. A burst of spawns calls create() together, and the record is only
    // written once the answer is back — without this, six workers would be six probes of a build the
    // first one is already asking about.
    if (this.clarifyProbePromise) return this.clarifyProbePromise;
    const run = (async () => {
      let out = null;
      try {
        out = await probeClarifyRoute({ url: d.url, headers: this.headersOf(d) });
      } catch (e) {
        out = { present: null, evidence: String((e && e.message) || e) };
      }
      this.clarifyProbeAt = now;
      if (out && (out.present === true || out.present === false)) {
        if (this.clarify.noteRoute({ present: out.present, evidence: out.evidence })) {
          this.onLog(`gateway: the clarify answer route is ${out.present ? "present" : "absent"} — ${out.evidence}`);
        }
      }
      return this.clarify.state();
    })();
    this.clarifyProbePromise = run;
    try {
      return await run;
    } finally {
      if (this.clarifyProbePromise === run) this.clarifyProbePromise = null;
    }
  }

  // The session row's cumulative output tokens, or null when the store cannot be read. Used to turn a
  // running turn's share into a throughput estimate.
  sessionOutput(thread) {
    try {
      const s = sessionUsage(thread, { dbPath: path.join(hermesHome(), "state.db") });
      return s && Number.isFinite(s.output_tokens) ? s.output_tokens : null;
    } catch {
      return null;
    }
  }

  // How many tokens this turn has produced so far: the session counter minus where it stood at the
  // moment the turn began.
  liveTurnOutput(j) {
    // The SESSION's counters, not the thread's: a turn that replaced a lost session is the first turn of a new
    // session, and reading the old id would measure another conversation's totals.
    const now = this.sessionOutput(j.sessionId || j.thread);
    if (now === null || j.baseOutput === null || j.baseOutput === undefined) return null;
    const output = now - j.baseOutput;
    return output > 0 ? { output } : null;
  }

  // A running turn has no `run.usage` yet, so the strip used to stay blank until the turn finished —
  // which read as "this agent has no stats" while every settled sibling had them. Reading the store
  // while the run is still going gives live numbers; the turn's own share is the delta since it began.
  refreshStats(j) {
    if (!j || j.status !== "running") {
      clearInterval(j?.statsTimer);
      if (j) j.statsTimer = null;
      return;
    }
    const before = j.stats ? JSON.stringify(j.stats) : "";
    this.fillStats(j);
    if (j.stats && JSON.stringify(j.stats) !== before) this.emit(j);
  }

  // The strip's numbers come from the store rather than from the run stream: on a gateway that runs
  // turns through its admission path no `run.usage` event is ever pushed, so these used to be blank.
  // Called while a run is going, when it settles, and once when the store is loaded — so old cards fill
  // in too.
  fillStats(j) {
    if (!j || !j.thread) return;
    try {
      // Date.parse(0) is the YEAR 2000, not "unset" — with that feeding `ended`, the elapsed time was
      // always negative and clamped to 0, so throughput and latency never appeared on a turn that had
      // just settled. Parse only a real stamp; otherwise fall back explicitly.
      const startedRaw = Date.parse(j.startedAt || "");
      const endedRaw = Date.parse(j.endedAt || "");
      const started = Number.isFinite(startedRaw) ? startedRaw : null;
      const ended = Number.isFinite(endedRaw) ? endedRaw : Date.now();
      const seconds = started ? Math.max(0, (ended - started) / 1000) : null;
      const liveOutput =
        j.tokens || j.baseOutput === null || j.baseOutput === undefined ? null : this.liveTurnOutput(j);
      const dbStats = usageStats(j.sessionId || j.thread, {
        turn: j.tokens || liveOutput,
        seconds,
        toolSeconds: toolSecondsFromLines(j.lines, { now: ended }),
        dbPath: path.join(hermesHome(), "state.db"),
        catalogPath: path.join(hermesHome(), "cache", "openrouter_model_metadata.json"),
        // The panel's own price cache, for the dollar figure on a session the store recorded no cost for.
        pricingPath: this.pricingPath,
        // Settled or running, one read per snapshot window. `settle()` clears the cached row the moment a
        // turn ends, so the first read after it is the final one rather than a running-era value — and the
        // settled card is not re-read on every 3 s tick for the rest of the panel's life.
        maxAgeMs: 3000,
      });
      if (!dbStats) {
        // The strip has nothing to read, but the turn's own growth does not come from the store: it is in the
        // gateway's log, and a card must not lose its figure because the store was busy.
        this.fillContextGrowth(j);
        return;
      }
      // A figure the gateway pushed itself is the measured one and wins; the rest are recomputed every
      // few seconds while a turn runs, so they must not be frozen by their own previous value.
      const merged = { ...dbStats, ...(j.gatewayStats || {}) };
      if (JSON.stringify(merged) !== JSON.stringify(j.stats || {})) j.stats = merged;
      // A SETTLED TURN'S SPEND IS WRITTEN DOWN (queue row 1331). The figure above is read out of the store by session
      // id, so it vanishes the moment that session row is pruned or the card's thread is detached; this is the copy
      // that outlives both. Recorded on every settled read rather than once, because a card RESTORED from the job
      // store never settles again and its spend must reach the file on the first read that sees it. Nothing is
      // written for a running turn: its figure is the live one, and the card counts that separately.
      if (!isLiveJobStatus(j.status)) this.recordSessionSpend(j);
      this.fillContextGrowth(j);
    } catch {
      /* the strip is a readout: never let it break a card */
    }
  }

  // WHAT THIS SESSION HAS COST, KEPT AFTER IT IS GONE (queue row 1331). One entry, keyed by session id, tied to the
  // queue row the run was cut for and the thread it ran on. A card total is the recorded spend of every finished
  // session on the card PLUS each thread's current session, counted once - so this has to be per session and never
  // per thread. Called from fillStats (a turn that has ended) and from replaceLostSession (a card moving to a new
  // session, whose old one keeps its figure). A job with no queue row, no session id or no priced figure writes
  // nothing: the store is evidence, and a zero would be an invented charge.
  recordSessionSpend(j) {
    if (!j || !this.sessionSpend) return null;
    const cardId = Number(j.queueRow);
    if (!Number.isFinite(cardId) || cardId <= 0) return null;
    const sessionId = String(j.sessionId || "").trim();
    const stats = j.stats && typeof j.stats === "object" ? j.stats : null;
    const usd = stats && Number.isFinite(stats.cost_usd) ? stats.cost_usd : null;
    if (!sessionId || usd === null) return null;
    const assistant = String(
      j.assistantId || (typeof this.assistantIdForJob === "function" ? this.assistantIdForJob(j) : "") || "",
    ).trim();
    return this.sessionSpend.record({
      assistant,
      cardId,
      thread: String(j.thread || "").trim(),
      sessionId,
      usd,
      estimated: stats.cost_estimated === true,
    });
  }

  // THE SWEEP THAT KEEPS THE SPEND STORE FROM GROWING FOR EVER (queue row 1334). One pass over the store, the rule in
  // `sessionSpendVerdict`, and ONE log line carrying the counts in and out, so growth is visible on the board rather
  // than only in the file's size. It runs at LOAD - the cheap half of the row's "on write or on load": a record is
  // written as each turn settles, so a write-time sweep would pay for it on every settle, while a load-time one reads
  // the queue files a handful of times per boot and keeps the window's 30 days of slack.
  //
  // IT WRITES ONLY WHEN IT DROPS SOMETHING. A sweep with nothing to drop leaves every byte and every mtime alone, so
  // two panels over one file cannot lose each other's fresh entry by rewriting an unchanged store; and when it DOES
  // have to write it compares the file's stamp with the one its decision was made against and refuses the write if the
  // file moved in between, rather than overwrite an entry another writer had just added. Every write is atomic
  // (SessionSpendStore.flush writes a temporary file beside the store and renames it), so a sweep can never be the
  // thing that truncates it.
  sweepSessionSpend({ now = Date.now(), windowDays = SESSION_SPEND_RETENTION_DAYS } = {}) {
    const store = this.sessionSpend;
    if (!store || !store.file) return null;
    const file = store.file;
    const hadFile = Boolean(store.stampNow());
    let quarantined = null;
    let quarantineFailed = null;
    try {
      quarantined = this.quarantineSessionSpend(file);
    } catch (e) {
      // The bad file is LEFT EXACTLY AS IT IS: a store this sweep cannot copy is not one it may empty.
      quarantineFailed = String((e && e.message) || e).split("\n")[0];
    }
    const entries = store.snapshot();
    const inCount = entries.size;
    const decidedAgainst = store.stamp;
    const cards = this.sessionSpendCards(entries.values());
    const counts = { open: 0, recent: 0, undated: 0, old: 0 };
    const kept = new Map();
    for (const [id, entry] of entries) {
      const verdict = sessionSpendVerdict(entry, cards.get(String((entry && entry.cardId) || "")), { now, windowDays });
      counts[verdict] += 1;
      if (verdict !== "old") kept.set(id, entry);
    }
    const moved = counts.old > 0 && store.stampNow() !== decidedAgainst;
    if (counts.old > 0 && !moved) {
      store.entries = kept;
      store.dirty = true;
      store.flush();
    }
    const days = Math.max(0, Number(windowDays) || 0);
    const boundary = new Date(Number(now) - days * 86_400_000).toISOString().slice(0, 10);
    const bits = [];
    if (!hadFile && !quarantined) bits.push("no store at this path yet");
    if (quarantined) bits.push(`quarantined ${displayPath(quarantined.destination)} (sha256 ${quarantined.sha256}, ${quarantined.bytes} bytes) and resumed empty`);
    if (quarantineFailed) bits.push(`the unreadable store was left as it is: ${quarantineFailed}`);
    bits.push(`in ${inCount}`, `out ${inCount - counts.old}`, `dropped ${counts.old}`);
    bits.push(`kept ${counts.open} open, ${counts.recent} closed inside ${days} days, ${counts.undated} undated`);
    if (counts.old > 0) bits.push(`all dropped closed before ${boundary}`);
    if (moved) bits.push("the file moved while this sweep decided, so nothing was written and the next sweep drops them");
    this.onLog(`session spend: sweep ${displayPath(file)}: ${bits.join("; ")}`);
    return {
      file,
      in: inCount,
      out: inCount - counts.old,
      dropped: counts.old,
      kept: { open: counts.open, recent: counts.recent, undated: counts.undated },
      quarantined: quarantined ? { destination: quarantined.destination, sha256: quarantined.sha256, bytes: quarantined.bytes } : null,
      wrote: Boolean(quarantined) || (counts.old > 0 && !moved),
    };
  }

  // WHICH CARDS ARE STILL OPEN (queue row 1334), read out of the queue files beside the job store. Only the assistants
  // the store actually names are read, so a store with nothing in it (the common boot) parses no queue at all; and one
  // unreadable queue is skipped rather than failing the sweep, which then dates that assistant's cards by their
  // entries' own `at`. A card keeps the shape the verdict needs: its queue `state` and its `doneAt`.
  sessionSpendCards(entries = []) {
    const cards = new Map();
    const dir = this.sessionSpendFile ? path.dirname(this.sessionSpendFile) : null;
    if (!dir) return cards;
    const root = path.join(dir, "assistants");
    const wanted = new Set();
    let every = false;
    for (const entry of entries) {
      const cardId = String((entry && entry.cardId) || "");
      const cut = cardId.lastIndexOf(":");
      if (cut > 0) wanted.add(cardId.slice(0, cut));
      else if (cardId) every = true;
    }
    if (!wanted.size && !every) return cards;
    let names = [];
    try {
      names = readdirSync(root, { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory())
        .map((dirent) => dirent.name);
    } catch {
      return cards;
    }
    for (const name of names) {
      if (!every && !wanted.has(name)) continue;
      let doc = null;
      try {
        doc = readQueueFile(path.join(root, name, "queue.json"));
      } catch {
        continue;
      }
      for (const task of Array.isArray(doc && doc.tasks) ? doc.tasks : []) {
        const id = Number(task && task.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        cards.set(`${name}:${id}`, { state: String((task && task.state) || ""), doneAt: (task && task.doneAt) || null });
      }
    }
    return cards;
  }

  // A STORE THAT CANNOT BE READ IS KEPT, NOT REPLACED (queue row 1334). A truncated or unparseable file is copied into
  // `backups/` beside it - the naming rule lib/state-backup.js owns, so the copy is `<file>.<YYYYMMDD-HHMM>` with a
  // short stamp and a plain `ls` of the state directory never shows a long digit run - with its bytes checked against
  // the source's sha256 and its mtime carried over, and only THEN is the live store resumed empty. Nothing here throws
  // out of the sweep body: a store the panel cannot read must not take the boot down with it, and it must not be
  // silently replaced either, which is what a parse-and-ignore alone would do. Answers the kept copy, or null when the
  // file parses (or is not there at all).
  quarantineSessionSpend(file) {
    if (!file) return null;
    let raw;
    try {
      raw = readFileSync(file, "utf8");
    } catch (e) {
      if (e && e.code === "ENOENT") return null;
      throw e;
    }
    let reason = "";
    let doc = null;
    try {
      doc = JSON.parse(raw);
    } catch (e) {
      reason = String((e && e.message) || e).split("\n")[0];
    }
    if (!reason) {
      if (doc && typeof doc === "object" && !Array.isArray(doc)) return null;
      reason = `it reads ${Array.isArray(doc) ? "an array" : typeof doc}, and the store is one object keyed by session id`;
    }
    const kept = backupFile({ file });
    // Resume EMPTY, in memory and on disk, so nothing reads the bad bytes again this run or the next.
    this.sessionSpend.entries = new Map();
    this.sessionSpend.dirty = true;
    this.sessionSpend.flush();
    return { ...kept, reason };
  }

  // HOW MUCH THIS TURN ADDED TO THE SESSION'S CONTEXT (queue row 1104), once per turn: `{first, last, delta, calls,
  // single, window}` on the job (plus `prev` on a single-call turn - the session size it inherited), or null when the
  // log cannot prove it.
  //
  // The window is the ceiling the card's own context gauge measures against - the reader's per-thread limit when one
  // is set, else the model's own window as the store measured it - so the head's figure and the gauge cannot disagree
  // about what "full" means. No ceiling, no denominator: the figure is still drawn, and says nothing about a window.
  //
  // Computed for a SETTLED turn only (a live one draws its clock and no figures, and the run still holds its last
  // call), and only once: the job keeps the answer, so a snapshot, a repaint and a second fillStats all read it back
  // rather than re-parsing the log. Persisted as nothing - a restart re-derives it from the log, which is the source
  // this number has, and a turn whose calls have rotated out comes back with no figure rather than a stale one.
  fillContextGrowth(j) {
    if (!j || j.contextGrowth !== undefined) return;
    if (isLiveJobStatus(j.status) || !j.startedAt || !j.endedAt) return;
    try {
      const window = Number(this.contextLimitFor(j.thread)) || Number(j.stats?.context_max) || null;
      j.contextGrowth = turnContextGrowth({
        session: j.sessionId || j.thread,
        also: j.thread,
        startedAt: j.startedAt,
        endedAt: j.endedAt,
        window,
      });
    } catch {
      // A figure that could not be read is no figure; the head then draws status and duration alone.
      j.contextGrowth = null;
    }
  }

  // Documents that arrived with a steer: they belong to the turn that was running when they landed.
  addAttachments(jobId, list) {
    const j = this.jobs.get(jobId);
    if (!j) return;
    const extra = normaliseAttachments(list);
    if (!extra.length) return;
    const have = new Set((j.attachments || []).map((a) => a.path));
    j.attachments = [...(j.attachments || []), ...extra.filter((a) => !have.has(a.path))];
    this.emit(j);
  }

  summary(j, { lines = TAIL } = {}) {
    const info = this.sessionInfoFor(j.thread);
    // The last console line, as text: the queue's requeue reason reads `last.finalMessage || last.lastLine`
    // (lib/assistant/queue-read.js `settleTasks`), so a run that ended without an answer still puts its own last
    // words on its row. A refused run's last line is the refusal sentence, provider's words included (row 1295).
    const all = Array.isArray(j.lines) ? j.lines : [];
    const lastLine = all[all.length - 1];
    // THE PAGE, NOT THE ARRAY (queue row 1639): `all` is what the record holds (up to MAX_LINES), `page` is what this
    // answer ships. `linesOmitted` below is the difference, so a cut is always stated by the card itself. A page of 0
    // is `[]`: `slice(-0)` is `slice(0)`, the whole array, which is the one arithmetic slip this line exists to avoid.
    const keep = Math.min(all.length, Math.max(0, lines));
    const page = keep ? all.slice(-keep) : [];
    return {
      id: j.id,
      status: j.status,
      // The card used to show a pid; a run is addressed by its run id instead.
      pid: null,
      runId: j.runId || null,
      prompt: j.prompt,
      yolo: j.yolo,
      origin: j.origin || null,
      // Set once a turn's subagent results have been sent back to it, so no reload, tab or second reader collects it
      // again (localStorage is per browser; this is per job).
      collected: j.collected || null,
      model: j.model, reasoningEffort: j.reasoningEffort ?? null,
      // What the thread is set to run with next: a pick on the card wins over what the last turn used.
      effectiveModel: this.modelFor(j.thread) || j.model || null,
      // The context ceiling the card measures itself against; null means the model's own window.
      contextLimit: this.contextLimitFor(j.thread),
      worktree: j.worktree,
      worktreePath: j.worktreePath || null,
      // The branch the panel cut for this run, and — once it has ended — what it left behind: the word it
      // ended on and the payload the board assistant is woken with. `tree` is measured at the end of the turn,
      // so it can also say that the worktree is gone.
      branch: j.branch || null,
      outcome: j.outcome || null,
      // THE TOOL-CALL CAP, ON THE SUMMARY (queue row 1625): `{hit, calls, cap}` when this run ended at its tool-call
      // budget, null otherwise. The queue row reads it to say CAPPED with the count it spent, and the continue brief
      // reads the same number - one record, no second derivation from a list that is capped at the same size.
      cap: j.cap || null,
      // The pipeline a TASK is on is `pipelineRun` on its queue row, not a field here: a tree carries no pipeline,
      // and a job record left over from the rung era keeps a stale `pipeline` that nothing reads.
      tree: j.tree || null,
      completion: j.completion || null,
      // The tree the card is FILED under. The recorded owner, except where it merely contains a run that sits in
      // `.worktrees/<name>`: that is the parent-row lie the attach fallback produced, and the page files cards by
      // this field, so the card must appear on the tree its run is in (lib/job-trees.js `filedOwnerPath`).
      ownerPath: filedOwnerPath(j),
      ownerPending: Boolean(j.ownerPending),
      projectPath: j.projectPath || null,
      // A clarify call this turn made was refused by the gateway BUILD rather than by policy. The board
      // assistant journals it once (it owns the journal) and the page reads the capability from the
      // assistant's state; the card only needs to know that this turn hit it.
      clarifyUnavailable: Boolean(j.clarifyUnavailable),
      cwd: j.cwd || null,
      thread: j.thread,
      turn: j.turn,
      // True for the board assistant's own turns: the one card no rule may wake it about.
      assistant: Boolean(j.assistant),
      // The assistant that started this run, so "whose turn is this" is a fact about the job store rather than an
      // inference from a tree path (lib/assistant.js `assistantIdForJob`).
      assistantId: j.assistantId || null,
      // THE GATEWAY PROFILE THAT SERVED THIS RUN (queue row 1027), the base it was posted to, and the refusal when
      // the profile could not serve it at all. The queue row's agent line and the job card's head draw their chip
      // from these, so a run on a second profile is never mistaken for a default one, and a refused run reads
      // refused-by-name instead of falling back to a base it never used.
      gatewayProfile: (j.gateway && j.gateway.profile) || null,
      gatewayBase: (j.gateway && j.gateway.base) || null,
      gatewayRefused: (j.gateway && j.gateway.refused) || null,
      // THE PARK ON AN UNSERVED PROFILE (queue row 1030): {kind, value, code, base, since, at, why} while a live card
      // waits for the gateway to serve its profile again, null otherwise. `value` is the profile name, so the card, the
      // queue row and the next sweep all read the same hold - and a release is the panel's own read of `served_profiles`,
      // never a person noticing a dead card.
      profileHold: j.profileHold || null,
      // THE QUEUE ROW THIS JOB WAS CUT FOR, written with the job itself (lib/jobs/job-record.js `queueRow`) and never
      // derived from the prompt. The row check reads it (lib/spawn-check.js `liveRunOfRow`), so a run whose row the
      // harvest has not linked yet is still that row's run - the window queue row 926 measured, where a panel bounce
      // between the cut and the link left a live job beside a row reading queued with no thread.
      queueRow: Number(j.queueRow) > 0 ? Number(j.queueRow) : null,
      // The panel's display name for this session, if it has been renamed.
      label: this.labelFor(j.thread),
      // THE ROW'S OWN TITLE, and never Hermes' session title. A session title is generated from the brief body, and
      // the measured defect was a brief that opened with a negation labelled with the thing it forbade (job
      // 91b460ea). The run record carries the row's title from its cut (lib/jobs/job-record.js); a run with no row
      // carries none, and shows its label or its thread instead of an invented sentence.
      title: j.title || null,
      // THE WORKER'S OWN LAST ACTIVITY, not the session row's stamp (queue row 1636). `sessionActiveAt` below carries
      // the stamp this field used to hold, and `panelBeatAt` carries the panel's own beat, so a liveness reader can
      // tell "the worker did something" from "the thread was touched" from "the panel looked". See the two helpers
      // over `quietSince` for the measurement this separation comes from.
      lastActiveAt: workerActiveAt(j),
      // When the THREAD this card runs on was last used, straight from the gateway's session store. A card that
      // continues an old thread inherits its stamp, which is why it is never a liveness clock for the run.
      sessionActiveAt: info.at,
      // When THIS PANEL last wrote anything about the card (its POST line, a steer, the reaper's own stand-down).
      // It proves the panel looked; it says nothing about the worker.
      panelBeatAt: panelBeatAt(j),
      // THE RUN'S OWN LAST EVENT, for the standing rule a manager follows (queue row 1636): a quiet run is stalled
      // only when its last event is a completed tool result, no child of its tree is alive and no approval is open.
      // `completedTool` is that first fact, stated by the panel instead of parsed out of the console by the reader.
      lastEvent: {
        name: j.lastEventName || null,
        at: Number(j.workerAt) || null,
        completedTool: String(j.lastEventName || "") === "tool.completed",
      },
      reply: Boolean(j.reply),
      existing: Boolean(j.existing),
      baseCheckout: Boolean(j.baseCheckout),
      // Rebuilt from the gateway's session store rather than from a run this panel watched.
      revived: Boolean(j.revived),
      replyTo: j.replyTo || null,
      maxTurns: j.maxTurns || null,
      budget: j.budget || null,
      sessionId: j.sessionId,
      // Present only on a repair whose thread had lost its session: {from, to, why, runId}. The card draws its
      // `new session` chip from this, so the reader can tell a cold repair from a warm retry at a glance.
      sessionReplaced: j.sessionReplaced || null,
      startedAt: j.startedAt,
      endedAt: j.endedAt,
      exitCode: j.exitCode,
      tokens: j.tokens,
      // HOW MUCH THIS TURN ADDED TO THE SESSION'S CONTEXT (queue row 1104): `{first, last, delta, calls, single,
      // window}` when the gateway's call lines prove it, null when they do not. A single-call turn carries `prev` too
      // (the session size it inherited, queue row 1132) and has `delta: null` when there is no earlier call to measure
      // against. The turn head draws the delta and,
      // in its parenthesis, `last` - the session size the turn ENDED at (queue row 1121) - while the window it
      // measured against moves to the hover; `tokens` above stays for the throughput it carries.
      contextGrowth: j.contextGrowth ?? null,
      // THE TURN'S TOOL CALLS, COUNTED (queue row 1121): monotonic for the turn's whole life, where `toolTimings`
      // below is capped and so only a floor. Null on a turn recorded before the counter existed, which is what tells
      // the head to fall back to the trimmed length and mark it "200+" at the cap. Never derived from
      // `contextGrowth.calls`: that is MODEL calls, and one model call can run many tools.
      toolCallCount: Number.isInteger(j.toolCallCount) ? j.toolCallCount : null,
      // WHERE THAT COUNT CAME FROM (queue row 1636): null on a turn this panel counted call by call, otherwise
      // `{source: "gateway-events", at, priorCount, priorSeq, replayCount, newCount, truncated}` for a card rebuilt from
      // the run's own event list after a re-attach. `truncated` means the gateway's ring had already dropped the front
      // of the list, so the figure is a FLOOR (the store's count plus the calls this panel had not counted), never a
      // claim about the run's total.
      countFrom: j.countFrom || null,
      // The cap the fallback is judged against, served rather than guessed by the page: a turn at it says "200+".
      toolCallCap: TOOL_TIMING_CAP,
      // Context / cache / latency readout the card draws above the reply box.
      stats: j.stats || null,
      durationMs: j.durationMs,
      // Every completed tool call's duration, newest last: `{tool, ms, call, at, error, id}`. On the summary so
      // `/api/jobs` answers "which call was slow" from the run record, and persisted so a restart keeps it.
      toolTimings: Array.isArray(j.toolTimings) ? j.toolTimings : [],
      // THE TURN'S OWN CADENCE (queue row 1256): the gap from a tool result to the next tool call, the last 32 of
      // them, with median and p95 over the gaps no person was inside; the time this run spent parked on an approval
      // or a clarify, under its own name; the window the figures cover; and the gap that is open right now. Built
      // fresh from the records on the job (lib/turn-latency.js), so the served figure and the stored gaps cannot
      // disagree, and a job with too few samples says so instead of printing a median of two numbers.
      turnLatency: turnLatencyPayload(j),
      transport: "runs",
      error: j.error || null,
      // WHAT REFUSED THIS RUN (queue row 1295), when the refuser was the provider or the gateway and not a rule:
      // `{by, kind, status, message, sentence, at}` with the refuser's own status and its own words. Null on a run
      // that did not fail and on one that ended for another reason. `error` above carries the same sentence, so a
      // surface that reads only `error` still says WHAT refused it; this field is what lets the row's chip, the
      // audit and a repair read the status and the words without parsing prose.
      refusal: j.refusal || null,
      // The last console line as text, so the row's requeue reason can carry it (see `lastLine` above).
      lastLine: lastLine && lastLine.text ? String(lastLine.text) : null,
      // WHICH KIND OF FAILURE THAT WAS (lib/cut-refusal.js): "refused" when a rule said no and nothing was cut,
      // "worktree" when git or the disk could not make the tree. Null on a run that failed for another reason, and on
      // every run that did not fail. Recorded so a reader, a repair and a test can tell the two without reading the
      // sentence, and persisted with the card so a restart does not blur them.
      errorKind: j.errorKind || null,
      errorCode: j.errorCode || null,
      // While the turn is held on the gateway's 429 cap: the attempt it is on, how many there will be, how
      // long the current hold is, and what the gateway said. The card draws its "waiting for a slot" head and
      // its countdown from this, and it is null on every turn that is not holding.
      waiting: j.waiting || null,
      // The gateway has been asked about this card's run and had no record of it: there is nothing left to
      // re-attach, so the card must stop offering to. The NOT-RUNNABLE chip reads this, and it is persisted
      // because the answer outlives the process that asked for it.
      runGone: Boolean(j.runGone),
      // A live card a restart restored that has NOT been answered for yet: the card is unresolved on the board, the
      // panel is holding no stream, and the pulse must not claim the gateway went quiet.
      restoredPending: Boolean(j.awaitingGateway),
      // THE THIRD STATE, as the page reads it (queue row 1207): true while the panel owes an answer about this
      // card's run and does not have one. `liveness` is the answer it did not get - `{at, verdict, http, error}` -
      // so the card can say why it is unresolved, and null once a real answer replaced it.
      unresolved: j.status === UNKNOWN_JOB_STATUS,
      liveness: j.liveness || null,
      // Files this agent produced that a reader would open (docs, scripts, keys), oldest first.
      artifacts: j.artifacts || [],
      // Documents the reader attached to this turn: links on the card, while the gateway got the paths
      // inside the prompt text (its runs API has no attachment field).
      attachments: j.attachments || [],
      // A steer that arrived too late to land: the card offers it back as an unsent draft rather than turning it
      // into a second answer the reader did not ask for.
      pendingSteer: j.pendingSteer || null,
      // Present only while the run is parked on a flagged command; the card renders its buttons
      // from `choices`, so the panel can never offer a choice the host did not allow. `answerable` is this
      // panel's own read of whether those buttons can lead anywhere: no run, no permitted choice, a closed
      // window or a record the gateway has proved it no longer holds all draw the note instead.
      // THE RECORD ID THE HISTORY KNOWS IT BY, on the summary: the page's approvals dock draws a run's approval
      // from this frame between snapshots (public/board/approvals.js applyRunApproval), and the snapshot's list
      // carries the same id (lib/approval-feed.js). One request cannot become two cards on the next frame.
      approval: j.approval ? { ...j.approval, key: this.approvalKey(j, j.approval), answerable: this.approvalAnswerable(j) } : null,
      // …and once answered, one line recording what was decided (the prompt text is kept too, so
      // the collapsed line can say what it approved without a second lookup).
      approvalDone: j.approvalDone || null,
      // Whether this card may offer its Steer control right now, and why not when it may not — ONE predicate
      // (public/core/steerable.js), read by the page from this field and by the steer route from the same object, so
      // a parked run or a run the gateway no longer has never offers a control the gateway would refuse.
      steerable: this.steerable(j),
      // The agent's `clarify` question while the turn is parked on it; `questionDone` is the one line
      // left behind once it is answered (or withdrawn with the turn). `questionsPending` is the rest of the SAME
      // CALL's questions, held because the card draws one at a time: the card lists them so the reader knows they
      // exist, and each keeps its own deadline (lib/jobs.js `promotePendingQuestion`). Absent on a single question.
      question: j.question || null,
      ...(Array.isArray(j.questionsPending) && j.questionsPending.length
        ? {
            questionsPending: j.questionsPending.map((q) => ({
              key: q.key || "",
              requestId: q.requestId || null,
              question: String(q.question || ""),
              choices: Array.isArray(q.choices) ? q.choices : [],
              deadline: Number(q.deadline) || null,
              timeoutSeconds: Number(q.timeoutSeconds) || null,
              at: q.at || null,
            })),
          }
        : {}),
      questionDone: j.questionDone || null,
      // Children this turn delegated, in the order they started. Only the gateway's lifecycle events feed
      // this: a child's own tool calls never reach the parent's stream.
      subagents: (j.subagents || []).map((s) => ({
        id: s.sessionId || s.ids[0] || null,
        goal: s.goal,
        index: s.index,
        running: s.running,
        status: s.status,
        duration: s.duration,
      })),
      live: this.liveOf(j),
      // The stuck-turn readout: null on a run that is moving, else `{state, quietSeconds, ...}` - `quiet` for a
      // live run whose stream has gone silent past the window, `reaped` for one the reaper stopped, `compacting`
      // for a silence the gateway explained. The card's chip is drawn from THIS field (public/render-jobs.js
      // stuckChipHtml), so a person sees a stuck run without reading the job store.
      stuck: this.stuckOf(j),
      // The landing time box (lib/watchdog.js): null unless this is a LIVE landing that is IDLE past its box without a
      // push, else `{state, minutes, boxMinutes, gate, idle, startedAt, repair}`. The box is the gate the brief
      // declares - 45 minutes for the full suite or the changed set, 15 for a mechanical landing - and a call in flight
      // is never flagged. The repair is a sentence, not a code: the card prints it, the manager cancels and re-issues
      // with `land:one`, and this panel never stops the run itself.
      landingBox: landingBoxOf(j),
      // What the reaper wrote when it stopped this run, and what the compaction trigger asked. Both are the
      // panel's own record of an act it took, not an inference: `reaped.at`/`reason` are the reason string the
      // card and the journal carry, and `compaction.state` is what the gateway answered (asked, refused,
      // unsupported, unreachable).
      reaped: j.reaped || null,
      // The reap the gateway's own word stood down (queue row 1022): null unless the last reaper pass found the
      // gateway still moving this run. The card draws it from `stuck.held` and the row can be read without the log.
      reapHeld: j.reapHeld || null,
      // The bounded wait a child nobody could attribute bought (queue row 1716): `{since, endsAt, runId, pids,
      // reason}` while the gateway has not answered about a run whose tree still has a process in it, null otherwise.
      // Nothing is reaped on it, which is why the card has to be able to say so without the panel log.
      orphanWait: j.orphanWait || null,
      // The salvage commit a reap or a lost run wrote in its tree (queue row 899), or null when there was nothing
      // to save. The card can name the sha and the sentence without reading git.
      salvage: j.salvage || null,
      // What the run's answer salvage decided (recordRunAnswer): `{at, why, chars, appended, how, lid|matchedLid}`.
      // Null on a turn where no answer was salvaged. The case is on the card's own record, so "the answer arrived
      // twice and the second copy was refused" is a fact a reader can see rather than infer from the console.
      answerSalvage: j.answerSalvage || null,
      // A turn whose stream was reset at line 0 (resetRunStream): `{at, why, dropped, kept}`.
      streamReset: j.streamReset || null,
      // A card that settled on the run's own ending while the panel had no event stream for it (settleOnRunStatus):
      // `{at, runId, runStatus, status, why, salvage, released}`. It is what lets a reader tell an ending the panel
      // watched from one it found already finished, without reading the log.
      resolvedWithoutStream: j.resolvedWithoutStream || null,
      // THE STRANDED MARK (sweepStrandedRuns): null, or `{at, since, quietSeconds, treeName, parked, reason, ...}`
      // for a live run whose silence is not a build - the gateway holds nothing this card is waiting for. The chip
      // and the assistant's `stranded` alert are both drawn from it, and it names the tree.
      stranded: j.stranded && isLiveJobStatus(j.status) ? j.stranded : null,
      // What the reader's own stop did (POST /api/jobs/stop), when that is what ended this run, and the tree's state
      // after it: `{tree, treeName, freed, heldBy}`. Both are the panel's records of an act it took.
      stopped: j.stopped || null,
      released: j.released || null,
      // THE UNATTACHED CARD'S TWO STAMPS (queue row 1620), and neither is `released` above (that one is what a stop
      // freed in the tree). `releasedAt` is the instant this card's LAST turn ended, for a finished turn whose cut
      // tree is gone; `archivedAt` is the same fact once that end is older than `archiveUnattachedDays`. Both are the
      // STORE's own measurements (lib/jobs.js sweepUnattachedArchive), so the page groups the card and hides the
      // archived ones from them instead of guessing from a tree list that may still be arriving.
      releasedAt: j.releasedAt || null,
      archivedAt: j.archivedAt || null,
      compaction: j.compaction || null,
      lines: page,
      // THE PAGE'S OWN ARITHMETIC (queue row 1639): what the record holds, and what this answer left behind. Both are
      // computed from the record, so a card cut to a page cannot read as a card that never had console lines.
      lineCount: all.length,
      linesOmitted: all.length - page.length,
    };
  }

  // What the card's pulse draws while the turn is live: this panel's heartbeat on the run's stream, never a
  // claim about what the model is thinking. `events` 0 means the gateway has sent nothing at all since the run
  // started - a gateway that is not sending, not a quiet agent. `stream` says whether there is a stream to
  // judge at all ('off' = this gateway does not advertise run_events_sse; the card is polled).
  liveOf(j) {
    if (!j || !isLiveJobStatus(j.status)) return null;
    const inflight = Array.isArray(j.inflight) ? j.inflight : [];
    const last = inflight[inflight.length - 1] || null;
    return {
      events: j.eventCount || 0,
      lastEventAt: j.lastEventAt || null,
      startedAt: Date.parse(j.startedAt || "") || null,
      seq: Number.isInteger(j.lastSeq) ? j.lastSeq : null,
      stream: j.streamMode === "poll" ? "off" : j.streamOpen ? "open" : "closed",
      streaming: Boolean(j.streaming),
      tool: last ? { name: last.tool, at: last.at } : null,
      // The gateway's last `hermes.status` frame, when it is the last thing this run said (lib/jobs.js consume()).
      // A compacting run is silent by design; this is the one fact that tells the card what the silence is.
      status: j.lastStatus || null,
    };
  }

  list({ lines = TAIL } = {}) {
    return [...this.jobs.values()]
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .map((j) => this.summary(j, { lines: pageOf(lines, j) }));
  }

  // A job as the store holds it, for callers that need a field the summary deliberately drops (the internal map is
  // not an API). The same lookup every route already does with `this.jobs.get(...)`.
  get(id) {
    return this.jobs.get(String(id || "")) || null;
  }

  emit(j) {
    this.revision += 1;
    // A PARK THAT IS GONE IS A PARK THAT CLOSED (queue row 1256). `j.approval` and `j.question` are cleared on every
    // path that ends a park - the gateway's own `approval.responded` and `clarify.settled`, the reader's answer, an
    // expiry, a run that ends - so this is the ONE place that has to notice, and the wait is written down before the
    // card that no longer draws its box is served.
    closeParkIfGone(j);
    this.onEvent({ type: "job", job: this.summary(j) });
    this.schedulePersist();
  }

  // Ownership decides WHICH container a card lives in (the unattached list or a worktree's agents
  // block), so a change has to reach every client as a list event, not just a job tick.
  emitJobs() {
    this.revision += 1;
    this.onEvent({ type: "jobs", jobs: this.list() });
  }

  loadLabels() {
    if (!this.labelsPath || !existsSync(this.labelsPath)) return new Map();
    try {
      const raw = JSON.parse(readFileSync(this.labelsPath, "utf8"));
      return new Map(Object.entries(raw || {}).filter(([k, v]) => typeof k === "string" && typeof v === "string"));
    } catch {
      return new Map();
    }
  }

  saveLabels() {
    if (!this.labelsPath) return;
    try {
      mkdirSync(path.dirname(this.labelsPath), { recursive: true });
      writeFileQueued(this.labelsPath, JSON.stringify(Object.fromEntries(this.labels), null, 0));
    } catch {
      /* a label we cannot persist is not worth failing a rename over */
    }
  }

  loadThreadModels() {
    if (!this.modelsPath || !existsSync(this.modelsPath)) return new Map();
    try {
      const raw = JSON.parse(readFileSync(this.modelsPath, "utf8"));
      return new Map(Object.entries(raw || {}).filter(([k, v]) => typeof k === "string" && typeof v === "string" && v));
    } catch {
      return new Map();
    }
  }

  saveThreadModels() {
    if (!this.modelsPath) return;
    try {
      mkdirSync(path.dirname(this.modelsPath), { recursive: true });
      writeFileQueued(this.modelsPath, JSON.stringify(Object.fromEntries(this.threadModels), null, 0));
    } catch {
      /* a preference we cannot persist is not worth failing a pick over */
    }
  }

  loadThreadContexts() {
    if (!this.contextPath || !existsSync(this.contextPath)) return new Map();
    try {
      const raw = JSON.parse(readFileSync(this.contextPath, "utf8"));
      return new Map(
        Object.entries(raw || {}).filter(([k, v]) => typeof k === "string" && Number.isFinite(Number(v)) && Number(v) > 0),
      );
    } catch {
      return new Map();
    }
  }

  saveThreadContexts() {
    if (!this.contextPath) return;
    try {
      mkdirSync(path.dirname(this.contextPath), { recursive: true });
      writeFileQueued(this.contextPath, JSON.stringify(Object.fromEntries(this.threadContext), null, 0));
    } catch {
      /* a ceiling we cannot persist is not worth failing a pick over */
    }
  }

  contextLimitFor(thread) {
    const n = Number(this.threadContext.get(thread));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }

  // 0 / empty clears it, which puts the card back on the model's own window.
  setThreadContext(thread, limit) {
    if (!thread) return { ok: false, error: "thread is required" };
    const n = Math.round(Number(limit) || 0);
    if (n > 0) this.threadContext.set(thread, n);
    else this.threadContext.delete(thread);
    this.saveThreadContexts();
    this.emitJobs();
    return { ok: true, thread, limit: n > 0 ? n : null };
  }

  modelFor(thread) {
    return this.threadModels.get(thread) || null;
  }

  // Empty clears the preference, so the thread goes back to whatever its runs were created with.
  setThreadModel(thread, model) {
    if (!thread) return { ok: false, error: "thread is required" };
    const clean = String(model ?? "").trim().slice(0, 200);
    if (clean) this.threadModels.set(thread, clean);
    else this.threadModels.delete(thread);
    this.saveThreadModels();
    this.emitJobs();
    return { ok: true, thread, model: clean || null };
  }

  labelFor(thread) {
    return this.labels.get(thread) || null;
  }

  // Rename a session for the panel only: whitespace collapsed, capped, empty clears the label.
  setLabel(thread, label) {
    if (!thread) return { ok: false, error: "thread is required", label: null };
    const clean = String(label ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (clean) this.labels.set(thread, clean);
    else this.labels.delete(thread);
    this.saveLabels();
    this.emitJobs();
    return { ok: true, label: clean || null };
  }

  // A job record that names a directory which is no longer there, resolved through the naming ledger (whose key is
  // the six-hex tag a rename keeps) or told plainly that it cannot be placed. The rename itself repoints every
  // record it can see (above), but a record that was ALREADY stale when this process booted — a card restored over
  // a tree renamed by an earlier process, or a tree another tool moved — was written with a path nothing will ever
  // move. `resolve` answers `{ path, branch }` for one dead reference, or null; a job nothing can place keeps its
  // record and says so, because a card that quietly quotes a dead path is the bug this exists to close.
  reconcileTreeRecords({ resolve = () => null, exists = (p) => existsSync(p) } = {}) {
    let moved = 0;
    let unresolved = 0;
    for (const j of this.jobs.values()) {
      const clean = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
      const paths = [...new Set([j.tree?.path, j.completion?.worktree, j.worktreePath, j.ownerPath, j.cwd].map(clean).filter(Boolean))];
      const gone = paths.filter((p) => !exists(p));
      if (!gone.length) continue;
      let hit = null;
      for (const p of gone) {
        hit = resolve({ job: j, path: p, branch: j.branch || j.tree?.branch || j.completion?.branch || null, projectPath: j.projectPath || null });
        if (hit?.path) break;
      }
      if (hit?.path && exists(hit.path)) {
        for (const p of gone) this.repointPath(p, hit.path, { branch: hit.branch || null, oldBranch: j.branch || null });
        moved += 1;
        continue;
      }
      // A record that ALREADY says its tree is gone has nothing left to reconcile: its note is the measurement's own
      // reason (a `-w` run that commits nothing has its tree removed at the end), and rewriting it on every boot
      // would replace a fact with a guess. Only a record still claiming a live tree can be quoting a dead path as
      // if it were where the work is.
      if (j.tree?.exists === false || j.completion?.treeExists === false) continue;
      const note = `the recorded path no longer exists (${gone[0]}) — the tree was renamed or removed, and the panel's naming ledger has no record of its new name`;
      if (j.tree) {
        j.tree.pathGone = true;
        j.tree.note = j.tree.note || note;
      }
      if (j.completion) {
        j.completion.treeExists = false;
        j.completion.treeNote = j.completion.treeNote || note;
      }
      j.treeStale = { path: gone[0], at: new Date().toISOString(), why: "the tree was renamed or removed; the naming ledger cannot place its new name" };
      unresolved += 1;
      this.emit(j);
    }
    return { moved, unresolved };
  }

  // One console line, on its way to the browser. The frame carries the run's live numbers too (when it has
  // any), because the card's pulse has to advance with the output: a second `job` summary per token is what
  // the throttle exists to avoid, and a pulse that only moved when a summary happened to arrive would sit
  // at "thinking 2s" for the whole turn.
  emitLine(j, line) {
    const live = this.liveOf(j);
    this.onEvent({ type: "jobline", id: j.id, line, ...(live ? { live } : {}) });
  }

  // ---- the gateway wait line --------------------------------------------------------------------
  // The console's statement of a run whose stream has said nothing yet. Pushed at SUBSCRIBE, because that is the one
  // moment the panel knows the run is live and has nothing to show: the card's head already carries the pulse, but the
  // body is where the reader is looking, and a blank body under a live head reads as a dead panel. The line is marked
  // `wait: "gateway"` so the page can tick its age from `at` and change the wording past PULSE_SILENT_SECONDS without a
  // repaint, and so the two ends below can find the same row again after a restart.
  pushGatewayWait(j) {
    const line = { kind: "dim", wait: "gateway", at: Date.now(), text: WAIT_LINE_TEXT };
    this.push(j, line);
    return line;
  }

  // The newest line still waiting on the gateway, or null. Found by the mark rather than by a field on the job so a
  // line carried in the store is still the same line to the next process.
  waitLineOf(j) {
    const lines = Array.isArray(j?.lines) ? j.lines : [];
    for (let i = lines.length - 1; i >= 0; i -= 1) if (lines[i]?.wait === "gateway") return lines[i];
    return null;
  }

  // The first event of ANY kind ends the wait - a row that still said "nothing yet" over a run that has plainly
  // produced output would be a stale claim. The SAME row is annotated with what was measured, never a second row, and
  // `mode: "set"` is what makes the page rewrite it in place and stop its clock.
  noteFirstEvent(j) {
    const line = this.waitLineOf(j);
    if (!line) return;
    line.wait = "first";
    line.text = `an event from the gateway arrived after ${fmtWait(Date.now() - (Number(line.at) || Date.now()))}`;
    this.emitLine(j, { ...line, mode: "set" });
  }

  // A run that settles having never sent an event says so ONCE, in the row the wait was drawn in. The mark moves to
  // "never", so a later settle, a repaint or a reload draws the finished sentence instead of a clock nobody stops.
  noteNoEventAtSettle(j) {
    const line = this.waitLineOf(j);
    if (!line) return;
    line.wait = "never";
    line.text = `the run ended after ${fmtWait(Date.now() - (Number(line.at) || Date.now()))} with no event from the gateway`;
    this.emitLine(j, { ...line, mode: "set" });
  }

  push(j, line) {
    // The console line is the source of the summary's `lastLine`, which the queue sweep's fingerprint
    // reads: every line that lands moves the store, whether or not a `job` frame follows it.
    this.revision += 1;
    line.lid = nextLineSeq();
    // When the line was written. The browser draws a live "running 42s" clock on an in-flight tool
    // call, and it has to survive a reload — so the stamp is the server's, not the tab's.
    if (!line.at) line.at = Date.now();
    // Assistant prose arrives as deltas interleaved with tool events, so keep one open line per
    // PARAGRAPH and grow it in place no matter what lands in between. Some phases resend everything
    // so far instead of a delta; detect that and replace rather than append.
    if (line.kind === "text") {
      // The first word of the reply is the boundary the thought led to: its row stops there, and the
      // words are drawn under it.
      this.closeReasoning(j);
      const fragment = stripAnsi(line.text ?? "");
      if (j.curText && !/^\s*\r?\n\s*\r?\n/.test(fragment)) {
        const prev = j.curText.text;
        const cumulative = fragment.length >= prev.length && fragment.trimStart().startsWith(prev.trimStart());
        j.curText.text = cumulative ? fragment.replace(/^\s*\n+/, "") : prev + fragment;
        // One line, grown in place - but not one frame per token: see TEXT_FLUSH_MS.
        this.queueText(j);
        // A URL the agent says out loud ("here: http://localhost:7440") is a deliverable like a file.
        this.scanUrls(j, fragment);
        return;
      }
      // `src` travels with the line: it is what a replay resets (lib/jobs.js runLines/resetRunStream), and a streamed
      // answer is a RUN line even though push() keeps it as the open paragraph and grows it in place.
      j.curText = { kind: "text", lid: line.lid, text: fragment.replace(/^\s*\n+/, ""), at: line.at, ...(line.src ? { src: line.src } : {}) };
      j.lines.push(j.curText);
      if (j.lines.length > MAX_LINES) j.lines.splice(0, j.lines.length - MAX_LINES);
      this.emitLine(j, { ...j.curText, mode: "new" });
      // The browser now holds this line, at this text. A `set` frame that repeats it would be a row re-parsed
      // for nothing (flushText below), so the emission is remembered per job, not per queue tick.
      j.textSent = { lid: j.curText.lid, text: j.curText.text };
      this.scanUrls(j, fragment);
      return;
    }
    // Anything else joining the console closes the open paragraph first, so the reader's lines are in
    // the order the run produced them even though the paragraph behind them was coalesced.
    this.flushText(j);
    // ...and closes the open thought: a call, a result, a panel note or the terminal line is what the
    // message did instead of thinking further.
    this.closeReasoning(j);
    if (line.kind === "result" || line.kind === "init") {
      j.curText = null;
      j.textSent = null;
    }
    j.lines.push(line);
    if (j.lines.length > MAX_LINES) j.lines.splice(0, j.lines.length - MAX_LINES);
    this.emitLine(j, line);
    // A dev server announces itself in a tool's output (`Serving on http://127.0.0.1:5173`) or in the
    // command that starts it, not in the agent's prose. Those are the URLs a reader wants to click.
    if (line.kind === "tool") this.scanUrls(j, line.text, "tool");
    else if (line.kind === "tool-out") this.scanUrls(j, line.text, "tool-out");
  }

  // The open paragraph, coalesced. `j.curText` already IS the one line the reader sees; this only decides
  // how often the browser is told it grew. One timer per job, and the timer never outlives the turn.
  queueText(j) {
    if (j.textTimer) return;
    j.textTimer = setTimeout(() => {
      j.textTimer = null;
      this.flushText(j);
    }, TEXT_FLUSH_MS);
    j.textTimer.unref?.();
  }

  // Write the open paragraph out now. Called by the clock above, before anything else joins the console,
  // and when the turn settles - the last fragments of an answer must not die with the timer.
  //
  // A frame the browser would draw identically is not sent. Some deltas change only whitespace that push()
  // strips, and every non-text line flushes the open paragraph before it joins, so the same text was going out
  // two or three times per second and the page re-parsed the row for each one (measured: ~half of the frames on a
  // growing paragraph were byte-identical to the one before, docs/console-redraw-spam.html).
  flushText(j) {
    clearTimeout(j.textTimer);
    j.textTimer = null;
    if (!j.curText) return;
    const sent = j.textSent;
    if (sent && sent.lid === j.curText.lid && sent.text === j.curText.text) return;
    j.textSent = { lid: j.curText.lid, text: j.curText.text };
    this.emitLine(j, { kind: "text", lid: j.curText.lid, text: j.curText.text, mode: "set" });
  }

  // A streamed reasoning CHUNK. The gateway's `reasoning.delta` arrives per token on the canonical
  // Runs SSE once the gateway-side relay is installed; the CLI has always shown these live. The panel
  // accumulates them into ONE growing block (a stable `at`, cumulative text) and emits a coalesced,
  // NON-PERSISTED `jobline` frame: appendJobLine() seeds the 🧠 pane from `line.think`, then returns on
  // `line.thinkOnly` so no console line is ever recorded. One frame per token would flood the
  // transcript and repaint the pane per character; TEXT_FLUSH_MS coalesces exactly like answer text.
  // The store poll (loadThinking) stays authoritative and replaces the preview wholesale at completion.
  noteReasoningDelta(j, evt) {
    const delta = String(evt.delta ?? "");
    if (!delta) return;
    if (!j.reasoningAt) j.reasoningAt = Date.now();
    j.reasoningLive = (j.reasoningLive || "") + delta;
    j.streaming = true; // the pulse: tokens are arriving, "thinking Ns" not "silent"
    this.queueReasoning(j);
  }

  // The thought of ONE assistant message ends when that message produces anything else: its words or
  // its call. The console draws one thinking row per segment, so the next delta after this must open a
  // NEW row (a new `at`) instead of growing the row above the call it has already led to.
  //
  // `thinkEnd` is a non-persisted frame of its own, not a side effect of the tool line: the console's
  // type gate can hold a tool line for a second or two behind the text still being typed, and the
  // "still thinking" mark has to stop at the boundary, not when the line is finally let through.
  closeReasoning(j) {
    if (!j.reasoningAt && !j.reasoningLive) return;
    this.flushReasoning(j);
    const at = j.reasoningAt;
    j.reasoningAt = null;
    j.reasoningLive = null;
    j.reasoningSent = null;
    if (at) this.emitLine(j, { kind: "dim", think: "", at, thinkEnd: true, thinkOnly: true });
  }

  queueReasoning(j) {
    if (j.reasoningTimer) return;
    j.reasoningTimer = setTimeout(() => {
      j.reasoningTimer = null;
      this.flushReasoning(j);
    }, TEXT_FLUSH_MS);
    j.reasoningTimer.unref?.();
  }

  // Only the words the reader has not been sent yet cross the wire.
  //
  // `j.reasoningSent` is what this turn last put on the stream, so the frame carries the tail after it and
  // `thinkFrom` says where that tail starts inside the block. Sending the whole block on every flush made the
  // cost quadratic in the length of the thought: one measured turn of a 48 kB block paid 5.1 MB of reasoning
  // frames, 99% of everything the tab received, and 107 times the block's own text. None of those repeats said
  // anything the reader had not already been given.
  //
  // A block that is NOT an extension of what was sent starts over at 0, which is the old whole-block frame and is
  // always paintable. Deltas only ever append, so this is a guard against a future caller, not a path a gateway
  // takes today.
  flushReasoning(j) {
    clearTimeout(j.reasoningTimer);
    j.reasoningTimer = null;
    if (!j.reasoningLive) return;
    const sent = typeof j.reasoningSent === "string" ? j.reasoningSent : "";
    if (sent === j.reasoningLive) return;
    const from = j.reasoningLive.startsWith(sent) ? sent.length : 0;
    const chunk = j.reasoningLive.slice(from);
    j.reasoningSent = j.reasoningLive;
    // emitLine() broadcasts a `jobline` frame but does NOT push into j.lines, so this is a preview,
    // never a persisted console line. `think` is the CHUNK, `thinkFrom` its offset, `at` the block it
    // belongs to; `thinkOnly` tells the browser to paint the pane and stop.
    this.emitLine(j, {
      kind: "dim", think: chunk, thinkFrom: from, at: j.reasoningAt, thinkOnly: true,
    });
  }

  // ---- artifacts ------------------------------------------------------------------------
  // A deliverable is something the reader acts on: a file an agent wrote, or a URL it handed over (a
  // dev server it started, a page it built). One ordered list, because the card shows one list.
  addArtifact(j, item) {
    j.artifacts = j.artifacts || [];
    const key = String(item.path || item.url || "").toLowerCase();
    if (!key) return false;
    if (j.artifacts.some((a) => String(a.path || a.url || "").toLowerCase() === key)) return false;
    j.artifacts.push({ ...item, at: item.at || Date.now() });
    this.schedulePersist();
    this.onEvent({ type: "job", job: this.summary(j) });
    return true;
  }

  addFileArtifact(j, file, bytes) {
    const p = String(file || "").split("\\").join("/");
    if (!isArtifactPath(p)) return false;
    return this.addArtifact(j, { kind: "file", path: p, bytes: Number(bytes) || null });
  }

  // A URL the agent presents - in its own words or in what a tool printed. The cap stops a chatty agent
  // from turning the list into a link dump.
  addUrlArtifact(j, url) {
    const raw = String(url || "").trim().replace(/[),.;:]+$/, "");
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if ((j.artifacts || []).filter((a) => a.kind === "url").length >= MAX_URL_ARTIFACTS) return false;
    return this.addArtifact(j, { kind: "url", url: parsed.toString() });
  }

  // `127.0.0.1:7473`, `localhost:3000`, `0.0.0.0:8080`, `[::1]:5173` - the way a dev server is usually
  // announced, and not something `new URL()` accepts without a scheme. Local and private hosts only:
  // `ratio:30` or `note:8080` in prose must not become a link.
  endpointUrl(token) {
    const text = String(token || "").trim();
    const m = /^([a-z0-9][a-z0-9.\-]*|\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})/i.exec(text);
    if (!m) return null;
    const host = m[1].toLowerCase();
    const port = Number(m[2]);
    if (!(port > 0 && port < 65536)) return null;
    if (!LOCAL_HOST.test(host)) return null;
    const slash = text.indexOf("/");
    return `http://${host}:${port}${slash >= 0 ? text.slice(slash) : ""}`;
  }

  // Every place a URL can show up in the console: the agent's prose, the command it ran, and the lines its
  // tools printed. Prose is taken as written; tool text only when it looks like a service endpoint, because
  // a `read_file` of a README or a `web_extract` page is full of links that are not deliverables.
  scanUrls(j, text, mode = "prose") {
    const body = String(text || "");
    // Only prose is streamed, and a fragment can end mid-address ("http://127.0.0."), which WHATWG URL
    // reads as 127.0.0.0. A match that runs to the end of a fragment is taken only when the fragment ends
    // on whitespace; otherwise the next fragment completes it and the settle pass reads the whole turn.
    const settled = (endAt) => mode !== "prose" || /\s$/.test(body) || endAt < body.length;
    const urlRe = /https?:\/\/[^\s<>"'`\]}]+/gi;
    let m;
    while ((m = urlRe.exec(body))) {
      if (!settled(m.index + m[0].length)) continue;
      const clean = m[0].replace(/[),.;:]+$/, "");
      if (mode !== "prose" && !isEndpointLike(clean)) continue;
      this.addUrlArtifact(j, clean);
    }
    if (mode === "tool-out") return; // a bare host:port in tool output is too often a build counter
    const bareRe = /(?<![\w.\-/@])(?:localhost|0\.0\.0\.0|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}(?:\/[^\s<>"'`]*)?/gi;
    while ((m = bareRe.exec(body))) {
      if (!settled(m.index + m[0].length)) continue;
      const url = this.endpointUrl(m[0]);
      if (url) this.addUrlArtifact(j, url);
    }
  }

  // The whole turn's prose, once it cannot change any more: the one place a URL split across two streamed
  // fragments is guaranteed to be whole.
  scanTurnUrls(j) {
    const text = (j.lines || [])
      .filter((l) => l.kind === "text")
      .map((l) => l.text)
      .join("\n");
    if (text) this.scanUrls(j, text, "final");
  }

  removeArtifact(j, key) {
    const k = String(key || "").toLowerCase();
    const before = (j.artifacts || []).length;
    j.artifacts = (j.artifacts || []).filter((a) => String(a.path || a.url || "").toLowerCase() !== k);
    if (j.artifacts.length === before) return false;
    this.schedulePersist();
    this.onEvent({ type: "job", job: this.summary(j) });
    return true;
  }

  findArtifact(key) {
    const k = String(key || "").toLowerCase();
    for (const j of this.jobs.values()) {
      const hit = (j.artifacts || []).find((a) => String(a.path || a.url || "").toLowerCase() === k);
      if (hit) return { job: j, artifact: hit };
    }
    return null;
  }

  // The write_file CALL names the target ("✍️ write_file · C:\\dir\\x.md"). Recorded too, because the
  // gateway's tool.completed preview for write_file is frequently empty, and a deliverable the agent
  // named and wrote should never be missing from the list for want of a result payload.
  noteArtifactCall(j, evt) {
    if (String(evt.tool || "") !== "write_file") return;
    let raw = String(evt.preview || "").trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        raw = String(parsed.path || parsed.file_path || parsed.resolved_path || "").trim();
      }
    } catch {
      /* plain text: the path itself */
    }
    const first = raw.split(/\r?\n/)[0].trim().replace(/^["']|["']$/g, "");
    if (!first) return;
    const abs = path.isAbsolute(first) ? first : path.resolve(j.cwd || process.cwd(), first);
    this.addFileArtifact(j, abs, null);
  }

  // `write_file` answers {resolved_path, bytes_written}: the file it wrote, by name.
  noteArtifact(j, evt) {
    if (String(evt.tool || "") !== "write_file") return;
    let body;
    try {
      body = JSON.parse(stripAnsi(evt.preview ?? ""));
    } catch {
      return; // not JSON: an error string, or prose from a tool that is not write_file
    }
    if (!body || typeof body !== "object") return;
    if (typeof body.resolved_path === "string") this.addFileArtifact(j, body.resolved_path, body.bytes_written);
  }

  // ---- worktree ------------------------------------------------------------------------
  // `hermes -w` used to branch and create the tree. The panel does it now, because the run body
  // carries a directory, not a flag. The branch is the panel's to name and the tree is the user's
  // to keep: nothing here deletes it.
  // The ref a new tree is cut from: the branch the project checkout is on, or the sha it is parked at. `git worktree
  // add -b <branch> <path>` with no start ref silently uses HEAD and forgets it, which is why the panel used to know
  // where a tree began only for as long as the reflog remembered. Read it here, pass it explicitly, record it.
  async startRefOf(repoDir) {
    try {
      const { stdout: cur } = await panelChildren.exec("panel", "git", ["-C", repoDir, "symbolic-ref", "--short", "HEAD"], { timeout: 15_000, kind: "git" });
      const name = String(cur || "").trim();
      if (name) {
        const { stdout: sha } = await panelChildren.exec("panel", "git", ["-C", repoDir, "rev-parse", name], { timeout: 15_000, kind: "git" });
        return { ref: name, sha: String(sha || "").trim() || null, how: name };
      }
    } catch {
      /* not a branch: fall through to the sha */
    }
    try {
      const { stdout: sha } = await panelChildren.exec("panel", "git", ["-C", repoDir, "rev-parse", "HEAD"], { timeout: 15_000, kind: "git" });
      const out = String(sha || "").trim();
      return out ? { ref: out, sha: out, how: "a detached HEAD" } : { ref: null, sha: null, how: "no HEAD yet" };
    } catch {
      return { ref: null, sha: null, how: "no HEAD yet" };
    }
  }

  // The start ref a CALLER NAMED for the cut - `SPAWN FROM <ref> <project>`, and the fan-out's base commit, which has
  // been passed this way since lanes first shared a base. It is resolved HERE, once, in the project's own repo:
  // `worktree add` resolves the ref again a moment later, and the record needs the commit the tree actually started
  // at, which nothing can recover after the cut.
  //
  // Three answers, and the record says which one it got:
  //   a LOCAL branch        -> `name` is that branch: the chart hangs the tree under it and a roll-up can merge back.
  //   a remote-tracking ref -> recorded as the ref, never as the chart parent (lib/parents.js `record`); there is no
  //                            local row to hang the tree under and nothing local to merge into.
  //   a tag or a commit     -> a start commit with no branch to name, unless a branch CARRIES the commit (below).
  //
  // A ref that resolves to NOTHING is a refusal, not a fallback to the checkout. A line that named a parent and
  // silently got the project's own branch instead would put the tree somewhere nobody asked for, and the worker's
  // brief would describe a parent its tree does not have.
  async namedStartRefOf(repoDir, ref, { mainBranch = null, allowCommit = false } = {}) {
    const name = String(ref ?? "").trim();
    if (!name) return null;
    const sha = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
    const at = String(sha || "").trim().toLowerCase();
    if (!/^[0-9a-f]{40,64}$/.test(at)) {
      // A POLICY REFUSAL (lib/cut-refusal.js): the ref the line named is not in this repo, so there is nothing to cut
      // from - a wrong name on the line, not a filesystem fault.
      throw Object.assign(new Error(`${name} is not a ref in ${repoDir} - nothing there to cut a tree from`), { code: "from-missing" });
    }
    // A SHA THE READER TYPED IS A CUT POINT WHEN A BRANCH CARRIES IT. The tree's parent record and its kind come from
    // a BRANCH - a tree pinned to a commit has nothing to hang under and nowhere to roll up to (reader decision
    // 2026-12-01, item 1) - so the commit is resolved to the branch git says contains it, and THAT branch is recorded
    // as the parent while the cut starts at the commit the line asked for. A commit no branch carries is still
    // refused BY NAME with the two remedies that work: the branch's name, or the remote's. The panel's own pipeline
    // cuts pass `allowCommit: true` - a round's stage is FROZEN to a commit on purpose, and its parent is the round,
    // not a branch a roll-up could arrive at.
    if (!allowCommit && /^[0-9a-f]{7,40}$/i.test(name)) {
      const carries = typeof this.branchContainingSha === "function" ? await this.branchContainingSha(repoDir, name) : null;
      if (carries?.branch) {
        return { ref: name, sha: at, name: carries.branch, remote: carries.remote === true, how: `the named commit ${name} on ${carries.branch}` };
      }
      throw Object.assign(
        new Error(
          `\`SPAWN FROM ${name}\` names a commit no branch carries - with no branch name the new tree would ` +
            `have no parent record and no kind. Name the BRANCH instead (\`SPAWN FROM <branch> KIND <kind>\`), or the ` +
            `REMOTE that carries it (\`SPAWN FROM origin/<branch> KIND <kind>\`)`,
        ),
        { code: "from-commit" },
      );
    }
    // A local branch: the short name is the reflexively correct spelling for `worktree add` and for the record.
    const short = name.replace(/^refs\/heads\//, "");
    if (short !== "HEAD") {
      const local = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${short}`]);
      if (local && String(local).trim().toLowerCase() === at) {
        return { ref: short, sha: at, name: short, remote: false, how: `the named parent ${short}` };
      }
    }
    // A remote-tracking ref, spelled either way (`origin/main`, or `main` when only the remote carries it). The
    // PROJECT'S MAIN one is recorded as `main`, not `origin/main`: main is the branch a worker's landing paragraph
    // names and the chart draws the tree beside, and a remote-tracking ref is not a branch on this machine. That is
    // the whole of item 3 - the parent record, the kind and the paragraph all read the name this returns.
    for (const candidate of [name, `origin/${name}`]) {
      const tracked = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${candidate}`]);
      if (tracked && String(tracked).trim().toLowerCase() === at) {
        const main = rootBranchName(candidate, mainBranch);
        return { ref: candidate, sha: at, name: main || null, remote: true, how: main ? `the named remote ${candidate} (${main})` : `the named ref ${candidate}` };
      }
    }
    return { ref: name, sha: at, name: null, remote: false, how: `the named ref ${name}` };
  }

  // The ROUND's parent ref: the tip of `origin/<branch>` (main, for a round), resolved here so the parent tree is cut
  // from the remote's main rather than from whatever the checkout happens to be standing on. A project with no such
  // remote-tracking branch - a fresh clone's first day, a fixture with no remote - falls back to the checkout's own
  // ref, which is what every cut did before rounds had a parent tree. The SHA is recorded with the cut: the branch is
  // named for the reader, the commit is what the round's trees start at.
  //
  // `remote: true` on the resolved answer is the fact the caller must not lose: `ref` here names a branch ON THE
  // REMOTE (`origin/main`), not a local one, so it can be recorded as the ref a tree was cut from but never as the
  // chart parent (lib/parents.js `record`).
  async remoteStartRefOf(repoDir, branch) {
    const name = String(branch ?? "").trim() || "main";
    const remote = `origin/${name}`;
    try {
      const { stdout } = await panelChildren.exec("panel", "git", ["-C", repoDir, "rev-parse", "--verify", "--quiet", `${remote}^{commit}`], { timeout: 15_000, kind: "git" });
      const sha = String(stdout || "").trim().toLowerCase();
      if (/^[0-9a-f]{40,64}$/.test(sha)) return { ref: remote, sha, how: remote, remote: true };
    } catch {
      /* no such remote-tracking branch: fall through to the checkout */
    }
    return this.startRefOf(repoDir);
  }

  // The remote-tracking ref that carries `branch`, as a short name (`origin/turnover`), or null. `origin` wins when
  // several remotes carry the name, because that is the panel's own convention (lib/projects.js); any other remote
  // is still an honest answer - a project may call its remote `github`.
  async remoteTrackingRefOf(repoDir, branch) {
    const name = String(branch ?? "").trim();
    if (!name) return null;
    const out = await gitOut(repoDir, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"]);
    if (!out) return null;
    const suffix = `/${name}`;
    const hits = out
      .split(String.fromCharCode(10))
      .map((line) => line.trim())
      .filter((line) => line && line.endsWith(suffix));
    return hits.find((line) => line === `origin/${name}`) || hits[0] || null;
  }

  // The start ref of a cut for a project that NAMES its turnover branch: that branch, not whatever the checkout is
  // standing on. This is the whole defect the project setting exists for - a checkout parked on master made every
  // tree's parent master, and every worker was briefed to push a new remote branch as a child of a branch that had
  // not landed.
  //
  //   the branch exists locally -> cut from it; nothing is created and nothing leaves the machine.
  //   it exists only on a remote -> create the LOCAL branch at that commit (`git branch --no-track`, a local write,
  //     never a push) and cut from it. A roll-up has to merge into a local branch, and the project has already said
  //     this name is the destination of its work.
  //   it exists nowhere -> null, and the caller falls back to the checkout's own ref. A name in a config file is not
  //     evidence that the branch exists; inventing it would be the same class of guess this module refuses.
  //
  // `remote: true` records that the branch is remote-backed, which the landing paragraph says out loud and which
  // changes nothing about where the work goes: it still rolls up LOCAL.
  async turnoverStartRefOf(repoDir, branch, { create = true } = {}) {
    const name = String(branch ?? "").trim();
    if (!name) return null;
    const local = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    if (local && /^[0-9a-f]{40,64}$/i.test(local)) {
      return { ref: name, sha: local.toLowerCase(), how: `the project's turnover branch ${name}`, name, turnover: true, remote: false };
    }
    const tracked = await this.remoteTrackingRefOf(repoDir, name);
    if (!tracked) return null;
    const sha = await gitOut(repoDir, ["rev-parse", `refs/remotes/${tracked}`]);
    // A DRY RUN MUST NOT WRITE. The branch is materialised from the remote here for a real cut; a caller asking
    // "what would this cut do" passes `create: false` and gets the remote-backed answer without the branch.
    if (create) {
      try {
        await panelChildren.exec("panel", "git", ["-C", repoDir, "branch", "--no-track", name, tracked], { timeout: 20_000, kind: "git" });
      } catch {
        // It may have appeared between the two reads (another cut, the reader), so ask once more before giving up: a
        // local branch that now exists is the answer, and anything else is not a start ref a roll-up can use.
        const again = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
        if (!again || !/^[0-9a-f]{40,64}$/i.test(again)) return null;
        return { ref: name, sha: again.toLowerCase(), how: `the project's turnover branch ${name}`, name, turnover: true, remote: true };
      }
    }
    return {
      ref: name,
      sha: sha && /^[0-9a-f]{40,64}$/i.test(sha) ? sha.toLowerCase() : null,
      how: `the project's turnover branch ${name}, created from ${tracked}`,
      name,
      turnover: true,
      remote: true,
    };
  }

  // Whether a named turnover branch has already LANDED on the project's main. `resolved` is the answer
  // `turnoverStartRefOf` returned; `mainBranch` is the project's base name. Returns `{ name, sha, mainRef }` when the
  // branch's tip is an ancestor of main - the one git fact that makes a container dead - and null otherwise.
  //
  // Deliberately git-only: a branch that merged with a squash has a tip main never contained, and this then says "not
  // landed" and keeps the old behaviour. Guessing from a PR's state would be a second, weaker answer to the same
  // question, and the cut needs the fact it can act on.
  async turnoverLanded(repoDir, resolved, mainBranch = "main") {
    const sha = String(resolved?.sha || "").trim();
    const name = String(resolved?.name || resolved?.ref || "").trim();
    if (!sha || !name) return null;
    const base = await this.mainRefOf(repoDir, mainBranch);
    if (!base) return null;
    if (!(await this.isAncestorOf(repoDir, sha, base.ref))) return null;
    // ANCESTRY IS NOT ENOUGH. A turnover branch CUT THIS MORNING stands at main's own tip, so its tip is trivially an
    // ancestor of main - and that container is the one its children must stack on. What makes a container DEAD is that
    // main has MOVED PAST it: the landing put its work on main and main then received more. So the count of commits
    // main has that the branch does not is the second half, and zero means "a fresh container, not a landed one".
    const behind = await gitOut(repoDir, ["rev-list", "--count", `${sha}..${base.ref}`]);
    const moved = Number(String(behind || "").trim());
    if (!Number.isFinite(moved) || moved <= 0) return null;
    // AND NEITHER IS "MAIN MOVED PAST AN EMPTY BRANCH" (queue row 899). A container cut from main and never committed
    // to is also an ancestor of main, and main moves past it within the hour on a busy board - so the two facts above
    // called it LANDED and a KIND turnover cut was refused with "a landed branch is not a container". It never carried
    // anything: it is UNUSED. The branch's own reflog is the only record of what it ever pointed at, and a reflog with
    // entries but not one `commit:` line is proof it never made a commit (the same read lib/scan.js makes for the
    // board's own NO COMMITS verdict). An unreadable reflog keeps the old answer: this stays a refusal rather than
    // handing the worker a branch nobody can vouch for.
    const reflog = await gitOut(repoDir, ["reflog", "show", "--format=%H %gs", `refs/heads/${name}`]);
    if (reflog !== null) {
      const ownCommits = reflog.split(String.fromCharCode(10)).filter((line) => /^[0-9a-f]{7,64} commit( \(amend\))?:/.test(line)).length;
      if (ownCommits === 0) return null;
    }
    return { name, sha, mainRef: base.ref, mainSha: base.sha, behind: moved };
  }

  // THE BRANCH'S TIP, PUT TO `turnoverLanded` (queue row 1764). The measurement the KIND turnover cut refuses on used
  // to be spelled inline at its one call site, so the pre-flight that answers the same question before the line could
  // only re-derive it - the drift this row is about. One method, one verdict.
  //
  // THE REMOTE IS A PLACE A CONTAINER STILL STANDS (queue row 1794). Measured 2027-01-01 at 11:41Z on
  // ai-provider-control: a KIND turnover cut was refused for `20270101_0546_KEY-741984_governanceSuiteTruth4` while
  // the project's turnover list was read empty and `spawn-check` answered ok, and the act that cleared it was
  // `git push origin --delete` on that branch. The branch was not on this checkout - it was the REMOTE-TRACKING ref,
  // which `turnoverStartRefOf` materialises into a local branch a few lines before the container is measured. So the
  // tip is read from the local branch first and from the remote-tracking ref second, and `where` says which one the
  // verdict came from, because that is what decides whether the operator's repair is a remote delete or a local one.
  // A remote-only branch has no local reflog, so the "never committed" guard cannot answer: the proof there is the
  // MERGE (`--ancestry-path --merges` from the tip to main), which is exactly "main took this branch in".
  // @returns {Promise<{name:string, sha:string, mainRef:string, mainSha:string, behind:number, where:string}|null>}
  async landedTurnoverBranch(repoDir, branch, mainBranch = "main") {
    const name = String(branch ?? "").trim();
    if (!repoDir || !name) return null;
    const main = String(mainBranch ?? "").trim() || "main";
    const local = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    const at = String(local || "").trim().toLowerCase();
    const hasLocal = /^[0-9a-f]{40,64}$/.test(at);
    // THE REMOTE IS READ EVEN WHEN A LOCAL COPY STANDS, because a local delete alone does NOT clear the wall: the cut
    // materialises a local branch from the tracking ref before it measures (`turnoverStartRefOf`), so the durable act
    // is the remote one and the sentence names both commands (queue row 1794).
    const tracked = await this.remoteTrackingRefOf(repoDir, name);
    if (hasLocal) {
      const found = await this.turnoverLanded(repoDir, { sha: at, name }, main);
      return found ? { ...found, where: tracked ? "remote" : "local", ref: tracked || null } : null;
    }
    if (!tracked) return null;
    const remoteSha = await gitOut(repoDir, ["rev-parse", `refs/remotes/${tracked}`]);
    const tip = String(remoteSha || "").trim().toLowerCase();
    if (!/^[0-9a-f]{40,64}$/.test(tip)) return null;
    const base = await this.mainRefOf(repoDir, main);
    if (!base || !(await this.isAncestorOf(repoDir, tip, base.ref))) return null;
    const behind = Number(String((await gitOut(repoDir, ["rev-list", "--count", `${tip}..${base.ref}`])) || "").trim());
    if (!Number.isFinite(behind) || behind <= 0) return null;
    const merged = await gitOut(repoDir, ["rev-list", "--max-count=1", "--merges", "--ancestry-path", `${tip}..${base.ref}`]);
    if (!String(merged || "").trim()) return null;
    return { name, sha: tip, mainRef: base.ref, mainSha: base.sha, behind, where: "remote", ref: tracked };
  }

  // THE PROJECT RECORD A NAME STANDS FOR, resolved the way `jobs.turnoverCutFor` resolves it but handed BACK instead of
  // planned from: the registry first (the settings save updates it, so the next read obeys), the config file second.
  // server.js injects it; a bare Jobs built by a test answers null, and a caller then says less rather than something
  // untrue.
  projectRecordOf(project) {
    if (project && typeof project === "object") return project;
    const name = String(project ?? "").trim();
    if (!name || typeof this.projectRecordFor !== "function") return null;
    try {
      return this.projectRecordFor(name) || null;
    } catch {
      return null;
    }
  }

  // THE CONTAINER A KIND TURNOVER CUT WOULD STAND ON, AND WHETHER IT HAS ALREADY LANDED (queue rows 1764, 1794).
  //
  // ONE FUNCTION, BOTH DOORS. The cut (`makeWorktree`) and the pre-flight (`Assistant#cutContainerCheck`) both call
  // THIS, with the same arguments, so the check cannot answer ok for a line the cut refuses. What makes them agree is
  // that the BRANCH is resolved here in the cut's own order, not by each caller: the branch NAMED for this cut (what
  // `jobs.create` reads through `turnoverBranchFor`, which answers the project's turnover branch for this key) wins,
  // then the plan for the feature's key, then a fresh derived name. Before this, the check planned from the key ALONE,
  // so a project whose list carries one keyless entry answered "" to `turnoverBranchForKey` and the check planned a
  // brand-new container that could not have landed - while the cut stood on the project's own branch and refused.
  // Measured 2027-01-01 11:41Z on ai-provider-control: check ok, cut refused, four manual clears in one night.
  // @returns {Promise<object|null>} {branch, key, policy, action, plan, landed, recorded}, or null when nothing plans
  async containerPlanFor({ project = null, key = "", phrase = "", namedBranch = "", landing = false, mainBranch = null, repoDir = null } = {}) {
    const featureKey = String(key ?? "").trim();
    const record = this.projectRecordOf(project);
    const projectName = String((typeof project === "string" ? project : record?.name) || "").trim();
    const named =
      String(namedBranch ?? "").trim() ||
      (projectName && typeof this.turnoverBranchFor === "function" ? String(this.turnoverBranchFor(projectName, featureKey) || "").trim() : "");
    let plan = null;
    let branch = named;
    let policy = named ? "named" : null;
    let action = named ? "cut" : null;
    if (!branch) {
      plan =
        typeof this.turnoverCutFor === "function"
          ? this.turnoverCutFor(projectName, featureKey, { name: String(phrase ?? ""), landing: landing === true })
          : planTurnoverCut({ project: record, key: featureKey, name: String(phrase ?? ""), landing: landing === true });
      if (!plan || plan.ok === false) return plan ? {branch: "", key: featureKey || null, policy: plan.policy || null, action: "refuse", plan, landed: null, recorded: null } : null;
      branch = String(plan.branch || "").trim();
      policy = plan.policy || null;
      action = plan.action || null;
    }
    if (!branch) return null;
    const dir = String(repoDir || record?.path || "").trim();
    const main = String(mainBranch ?? "").trim() || String(record?.mainBranch ?? "").trim() || "main";
    const landed = dir ? await this.landedTurnoverBranch(dir, branch, main) : null;
    // DOES THE PROJECT'S LIST STILL NAME IT? The old sentence sent the operator at this field; the answer is measured
    // here so the refusal can say whether that field IS the wall (queue row 1794).
    const recorded = record
      ? turnoverBranchesOf(record).some((entry) => String(entry?.branch || "").trim().toLowerCase() === branch.toLowerCase())
      : null;
    return { branch, key: featureKey || null, policy, action, plan, landed, recorded };
  }

  // THE CONTAINER A KIND TURNOVER CUT WOULD STAND ON, AND WHETHER IT HAS LANDED (queue row 1764). The pre-flight asks
  // this before the line is written and the cut asks its own plan for the same branch, so a landed container cannot be
  // refused at the cut and accepted by the check a minute earlier. `project` is the project record (or its name),
  // `key` the campaign key the cut files under, `phrase` the words a NEW container would be named from.
  // It is `containerPlanFor` with the answer narrowed to what the check prints, so there is one resolver and not two.
  // @returns {Promise<{branch:string, key:string|null, policy:string|null, action:string|null, landed:object|null, recorded:boolean|null}|null>}
  async turnoverContainerCheck({ project = null, key = "", phrase = "", mainBranch = null, repoDir = null, namedBranch = "", landing = false } = {}) {
    const planned = await this.containerPlanFor({ project, key, phrase, namedBranch, landing, mainBranch, repoDir });
    if (!planned || !planned.branch) return null;
    return {
      branch: planned.branch,
      key: planned.key,
      policy: planned.policy,
      action: planned.action,
      landed: planned.landed || null,
      recorded: planned.recorded,
    };
  }

  // Whether a configured turnover branch is a branch git can actually point at, and whether it is remote-backed.
  // Used by the paragraph for a tree that an older cut started from main (or a run in an existing tree): the config
  // names the destination, but a name in a file is not evidence that the branch exists, and a worker told to merge
  // into a branch nobody has would fail at the last step.
  async turnoverState(dir, branch) {
    const name = String(branch ?? "").trim();
    if (!name) return { present: false, remote: false };
    const local = await gitOut(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    if (local && /^[0-9a-f]{40,64}$/i.test(local)) return { present: true, remote: false };
    const tracked = await this.remoteTrackingRefOf(dir, name);
    return tracked ? { present: true, remote: true } : { present: false, remote: false };
  }

  // ---- the tree wait book (docs/pipelines.md §6: the wait that must not be a sleeping worker) -----------------------
  // A stage whose exit is the REVIEWER's answer ends its turn and registers a timed re-check on the TREE, and the
  // panel - not the worker - waits. The record is the tree wait book's `pipelineWait` field, so it survives the 80-job
  // ring and a restart, and a second panel reads it. Every clock here is an argument; nothing in this section sleeps
  // or polls. The book holds NO rung: no id, no stage, no history - only what this tree is waiting on.
  waitRecordFor(tree) {
    if (!tree) return null;
    if (this.treeWaits && typeof this.treeWaits.get === "function") {
      try {
        return this.treeWaits.get(tree) || null;
      } catch {
        return null; // an unreadable book is no record: the caller's answer is "nothing is waiting"
      }
    }
    return null;
  }

  // The document a wait is about, resolved from the WAIT's own `pipeline` and from the PDL bundle and nothing else.
  // A tree record carries no id to fall back on, and a job record's stale `pipeline` field is never read. The
  // `record` argument is kept for the callers that already pass it and is deliberately unused.
  pipelineDefinitionOf(record, wait = null) {
    const id = String((wait && wait.pipeline) || "").trim();
    if (!id) return null;
    try {
      const source = readPipelineSource(this.config);
      return source && source.ok === true ? pipelineById(source.bundle, id) : null;
    } catch {
      return null; // an unreadable document is no definition: the caller's answer is "nothing is waiting"
    }
  }

  reviewWaitStage(tree) {
    const record = this.waitRecordFor(tree);
    if (!record) return { record: null, definition: null, stage: null, wait: null };
    const wait = record.pipelineWait && typeof record.pipelineWait === "object" ? record.pipelineWait : null;
    const definition = this.pipelineDefinitionOf(record, wait);
    const stageId = String((wait && wait.stage) || "").trim();
    const stage = definition && Array.isArray(definition.stages) ? definition.stages.find((s) => s.id === stageId) || null : null;
    return { record, definition, stage, wait };
  }

  // Write a tree's wait record back to the durable book. Null when the book refused the write - a wait nobody can
  // read back is not one, and the caller must not report it. A Jobs built by a test has no book and keeps the record
  // in hand, which is what the wait tests drive.
  writeTreeWait(tree, record, { log = this.onLog } = {}) {
    if (!tree || !record) return null;
    if (!this.treeWaits || typeof this.treeWaits.set !== "function") return record; // a Jobs built by a test
    let stored = null;
    try {
      stored = this.treeWaits.set(tree, record);
    } catch (e) {
      stored = null;
      log(`tree waits: could not write the record for ${tree}: ${String((e && e.message) || e)}`);
    }
    if (!stored) {
      log(`tree waits: the record for ${tree} was not written - the book refused it, so nothing about this stage is in force (the stage itself stands)`);
      return null;
    }
    return stored;
  }

  // Set (or clear) the tree's timed re-check. `null` clears it: the exit matched, the PR ended, or the stage moved on.
  // A tree with no record yet gets one: the first hold (a stage's run) is written before any review wait exists, and
  // the book is keyed by the tree rather than by a rung.
  recordPipelineWait(tree, wait) {
    const record = this.waitRecordFor(tree) || {};
    const next = { ...record };
    if (wait && typeof wait === "object") next.pipelineWait = wait;
    else delete next.pipelineWait;
    return this.writeTreeWait(tree, next);
  }

  // THE READ IS STAMPED ON THE TREE'S RECORD (docs/pipelines.md §6). Two owners serve one advance: the timer reads the
  // pull request, and the driver moves the row. The driver has no reader of its own, so a driver that cannot see the
  // read takes the rail edge the moment a stage's run ends - before any read exists - which is how a DECLINED pull
  // request walked on to approve and merge. The fact lives BESIDE the wait rather than inside it because a read that
  // ends the pull request clears the wait, and the reason the walk stopped has to outlive the record it came from.
  recordReviewRead(tree, fact) {
    if (!tree || !isObject(fact)) return null;
    const record = this.waitRecordFor(tree);
    if (!record) return null;
    return this.writeTreeWait(tree, { ...record, reviewRead: fact });
  }

  // The stamped read of one stage, for the caller deciding about the same advance. `null` is the honest answer when the
  // book holds no read, or one made before the stage's current visit: a read is an instant, and reusing an instant from
  // the last round would take an edge on a fact that no longer describes this one.
  reviewReadFor(tree, stage = null, { pipeline = null, enteredAt = null } = {}) {
    const record = tree ? this.waitRecordFor(tree) : null;
    const fact = record && isObject(record.reviewRead) ? record.reviewRead : null;
    if (!fact) return null;
    const wanted = String(stage || "").trim();
    if (wanted && String(fact.stage || "").trim() !== wanted) return null;
    const document = String(pipeline || "").trim();
    if (document && fact.pipeline && String(fact.pipeline).trim() !== document) return null;
    const since = Date.parse(String(enteredAt || ""));
    const read = Date.parse(String(fact.at || ""));
    if (Number.isFinite(since) && Number.isFinite(read) && read < since) return null;
    return { ...fact };
  }

  // ---- the hold: a pipeline row's live stage, in the same book ---------------------------------------------------
  // The second kind of wait (lib/pipelines.js §6). A stage's run is CUT — the row linked to the worker — and the row is
  // held on the tree's own record, keyed to that run. Nothing is started by the hold and nothing is parked by it: it is
  // the durable sentence "this row is on this stage, and that stage's run is job X", which is what lets the panel's
  // timer read the settle and advance the row without a person, and what stops a second owner starting the stage again.
  holdPipelineStageRun({ tree, pipeline = null, stage = null, visit = null, thread = null, job = null, branch = null, at = new Date().toISOString() } = {}) {
    if (!tree) return null;
    const wait = stageRunWaitFor(stage, { pipeline, visit, thread, job, branch, at });
    if (!wait) return null;
    const stored = this.recordPipelineWait(tree, wait);
    if (!stored) return null;
    this.onLog(`pipeline hold: ${tree} is on ${wait.pipeline ? `${wait.pipeline} · ` : ""}${wait.stage} - the run ${wait.job || wait.thread} is held in the book, so the panel advances this stage when it settles`);
    return stored.pipelineWait || null;
  }

  // The run this tree is held on ended. The stamp is the driver's fallback clock: the book keeps first refusal on the
  // advance for HOLD_OWNER_MS from here, and after that the queue's own pass may read the settle rather than waiting
  // for a ticker somebody stopped.
  stampPipelineHold(j, { now = Date.now() } = {}) {
    const tree = treeOfJob(j);
    if (!tree) return null;
    const { wait } = this.reviewWaitStage(tree);
    if (!isRunWait(wait)) return null;
    if (wait.job && String(wait.job) !== String(j?.id || "")) return null;
    if (!wait.job && wait.thread && String(wait.thread) !== String(j?.thread || "")) return null;
    const stored = this.recordPipelineWait(tree, { ...wait, settledAt: new Date(now).toISOString() });
    // The run's END is the event this hold was written for, so the panel is told NOW instead of being left to its
    // minute ticker (§6.7). Deferred by one turn of the event loop on purpose: this runs inside the run's own settle,
    // and the advance it asks for may cut a tree and start the next stage — work that must not happen in the middle of
    // finishing the run that just ended. A hook that throws is the panel's own log line, never a failed settle.
    if (stored && this.onStageSettled) {
      const settle = { tree, job: j?.id || null, stage: wait.stage || null, visit: wait.visit ?? null, at: new Date(now).toISOString() };
      setImmediate(() => {
        try {
          this.onStageSettled(settle);
        } catch (e) {
          this.onLog(`pipeline hold for ${tree}: the settle hook threw — ${String((e && e.message) || e)}`);
        }
      });
    }
    return stored;
  }

  // Clear the hold only when it is still the one the caller read — a compare-and-set, not a delete. Between the sweep's
  // read and this call the row can have moved and the next stage's cut can have written a NEW hold; clearing that one
  // would be the advance it is trying to prevent. Returns the wait it removed, or null when somebody else's is in force.
  clearPipelineHold(tree, { job = null, stage = null, visit = null } = {}) {
    const { wait } = this.reviewWaitStage(tree);
    if (!isRunWait(wait)) return null;
    if (job != null && String(wait.job || "") !== String(job)) return null;
    if (stage != null && String(wait.stage || "") !== String(stage)) return null;
    if (visit != null && Number(wait.visit) !== Number(visit)) return null;
    const stored = this.recordPipelineWait(tree, null);
    return stored ? { cleared: true, wait } : null;
  }

  // Called at the settle of a turn. If this card's tree stands on a stage whose exit is the reviewer's answer, the
  // panel waits — registered on the TREE, with the thread the wake has to be a turn on. Idempotent within one stage:
  // a second turn in the same stage keeps the clock already running, because restarting the hour on every turn in the
  // loop is exactly how a wait never fires.
  //
  // The review fact is read from the DOCUMENT the wait names: the GATE a PDL document puts after the stage
  // (`reviewExitOf`). A tree carries no pipeline, so the document id always rides the wait - it is the one durable
  // place that can say which document the stage came from.
  registerPipelineWait(j, { now = Date.now() } = {}) {
    const tree = treeOfJob(j);
    if (!tree) return null;
    const { record, definition, stage, wait } = this.reviewWaitStage(tree);
    if (!record || !stage) return null;
    const ownExit = reviewExitOf(stage, null);
    // A stage states its exit on the gate after it; the gate is recorded on the wait only when it is what the wait is
    // reading.
    const gate = ownExit ? null : reviewGateFor(definition, stage.id);
    const exit = ownExit || reviewExitOf(stage, gate);
    const check = String((exit && exit.check) || "").trim();
    if (wait && wait.stage === stage.id && wait.check === check) return wait;
    // The branch rides the wait: the host read a day from now has no card left to ask for it (the job ring keeps 80
    // conversations) and the tree's own HEAD may have moved. The first turn of the thread knows it.
    const branch = j?.branch || this.firstOfThread(j?.thread)?.branch || null;
    // The clock a comment is measured against: THIS stage's entry, carried by the wait the stage's run wrote. A wait
    // that starts days ago would read a comment from before the stage as new.
    const entered = wait && String(wait.stage || "").trim() === stage.id ? String(wait.at || wait.since || "").trim() : "";
    const lastSeen = entered || new Date(now).toISOString();
    const onDocument = (definition && definition.id) || (wait && wait.pipeline) || null;
    const seeded = reviewWaitFor(stage, { at: new Date(now).toISOString(), lastSeen, thread: j?.thread || null, branch, pipeline: onDocument, gate });
    if (!seeded) return null;
    this.onLog(
      `pipeline wait: ${tree} is on ${onDocument || "a pipeline"} · ${stage.id}, whose ${
        gate ? `gate ${gate.id} verifies ${seeded.check}` : `exit is ${seeded.check}`
      } - the turn ends here and the panel re-checks in ${Math.round(seeded.every / 60000)} min (no run is held)`,
    );
    // The WAIT is the answer, not the whole record: a caller asking "what is waiting here" must not have to know what
    // else the booth holds. A book that refused the write answers null - nothing is waiting.
    const stored = this.recordPipelineWait(tree, seeded);
    return stored ? stored.pipelineWait || null : null;
  }

  // Every record that is due now, read from the book itself: a wait registered by another panel, or before a restart,
  // is due here too. The tree key is the book's (normalised), which is what `TreeWaits` files and `set` expects.
  duePipelineWaits({ now = Date.now() } = {}) {
    const out = [];
    if (!this.treeWaits || typeof this.treeWaits.doc !== "function") return out;
    let doc = null;
    try {
      doc = this.treeWaits.doc({ fresh: true });
    } catch {
      return out;
    }
    for (const [tree, record] of Object.entries((doc && doc.trees) || {})) {
      const wait = record && typeof record === "object" ? record.pipelineWait : null;
      if (!wait || typeof wait !== "object") continue;
      if (!waitIsDue(wait, { now })) continue;
      out.push({ tree, record, wait });
    }
    return out;
  }

  // One tick of the stage timer: every due record, one host read each, and either an advance (a wake on the same
  // thread with the next stage's prompt) or the next check. `readReview` and `wake` are the server's two halves — the
  // host read and the turn — and `promptValues` fills the next stage's holes. Nothing here awaits a delay: a tick that
  // finds nothing is a no-op, and a tick that finds an answer spends one read and one short turn.
  async sweepPipelineWaits({ now = Date.now(), readReview = null, wake = null, promptValues = null, advance = null, log = this.onLog } = {}) {
    const result = { checked: 0, skipped: 0, wanted: 0, woke: 0, advanced: 0, rescheduled: 0, held: 0, closed: 0, refused: 0, errors: [] };
    if (typeof readReview !== "function" || typeof wake !== "function") {
      result.errors.push({ tree: null, error: "a sweep needs a host read and a wake — nothing was checked" });
      return result;
    }
    // A pass slower than the tick must not stack up behind itself (the scheduler's own `liveRunning` rule).
    if (this.waitsRunning) {
      result.skipped = 1;
      return result;
    }
    this.waitsRunning = true;
    try {
      for (const item of this.duePipelineWaits({ now })) {
        result.checked += 1;
        try {
          await this.checkPipelineWait(item, { now, readReview, wake, promptValues, advance, result, log });
        } catch (e) {
          const why = String((e && e.message) || e);
          result.errors.push({ tree: item.tree, error: why });
          log(`pipeline wait for ${item.tree}: ${why}`);
        }
      }
    } finally {
      this.waitsRunning = false;
    }
    return result;
  }

  async checkPipelineWait(item, { now, readReview, wake, promptValues, advance = null, result, log }) {
    const { tree, record, wait } = item;
    // A HOLD is the second kind of wait: the stage's own run is the answer, so there is no exit to read and no prompt to
    // render. It is checked against the job store and, once the run is no longer live, handed to the one advance seam.
    if (isRunWait(wait)) {
      await this.checkRunHold(item, { now, advance, result, log });
      return;
    }
    // The stage the WAIT is on, resolved the one way a settle resolves it: the wait's own `pipeline` and `stage`, read
    // from the PDL bundle. A tree carries no rung, so there is nothing else to ask. `readReview` and `nextStageOf` must
    // be asked about the same stage the registration read the check from, or the answer and the rail disagree.
    const { definition, stage } = this.reviewWaitStage(tree);
    if (!stage) {
      // The document or the stage went away under a live wait (a dropped definition, an edited file). Closing it with
      // a sentence is the honest answer: a record re-checked forever against a stage that cannot be found is a loop.
      result.refused += 1;
      this.recordPipelineWait(tree, null);
      const named = String((wait && wait.pipeline) || "").trim();
      const at = String((wait && wait.stage) || "").trim();
      log(`pipeline wait for ${tree}: ${definition ? `pipeline "${named}" holds no stage "${at}"` : `pipeline "${named}" is not in the pipeline document`} - the wait is closed, nothing will wake this tree again`);
      return;
    }
    // The document's name for the row: the wait's own `pipeline`, so a wake never names a document the row is not on.
    const pipelineName = (definition && definition.id) || (wait && wait.pipeline) || "a pipeline";

    // The claim goes down BEFORE the read, so a second tick, a second panel or a restart between the read and the run
    // meets a claim instead of starting a second wake on the same thread.
    const claim = claimWait(wait, { now });
    if (!claim.ok) {
      result.wanted += 1;
      log(`pipeline wait for ${tree}: ${claim.why}`);
      return;
    }
    if (!this.recordPipelineWait(tree, claim.wait)) {
      result.refused += 1;
      return;
    }

    let observation = null;
    try {
      observation = await readReview({ tree, record, stage, wait: claim.wait });
    } catch (e) {
      observation = { ok: false, why: `the host read threw: ${String((e && e.message) || e)}` };
    }
    const outcome = readReviewExit(reviewExitOf(stage, reviewGateFor(definition, stage.id)), observation, { lastSeen: claim.wait.lastSeen });
    // The read is stamped before any branch settles the wait, so the driver's next pass reads the same answer this
    // tick acted on - and a read that ENDS the pull request leaves its reason on the record even though the wait below
    // is cleared.
    const stampedRead = this.recordReviewRead(tree, reviewReadOf(claim.wait, observation, outcome, { at: new Date(now).toISOString() }));
    const settled = settleWait(claim.wait, { now, outcome });

    if (settled.advance) {
      // The next stage is the GRAPH's answer, not the reading order's. A review loop draws the answer to a comment as
      // a capped loop and the approval as a sequence, and only the review's own fact says which is due; `nextStageOf`
      // is where that fact and the cap live. A definition with no handoffs still falls back to the reading order
      // inside it, which is what this call did before the rail could read a review.
      //
      // The run view is taken AT the wait's stage: a tree record has no stage of its own, so the wait is the only
      // place that knows which visit this is.
      const step = nextStageOf(definition, { ...(record || {}), stage: stage.id }, { review: { observation, lastSeen: claim.wait.lastSeen } });
      if (!step.ok) {
        result.refused += 1;
        this.recordPipelineWait(tree, null);
        log(`pipeline wait for ${tree}: ${outcome.why} - but the rail refuses the next stage: ${step.reason} (the wait is closed and the tree stays on "${stage.id}" for a decision)`);
        return;
      }
      if (step.done) {
        result.closed += 1;
        this.recordPipelineWait(tree, null);
        log(`pipeline wait for ${tree}: ${outcome.why} - and "${stage.id}" is the last stage of "${pipelineName}", so the wait is closed`);
        return;
      }
      const next = step.stage;
      if (!next) {
        result.refused += 1;
        this.recordPipelineWait(tree, null);
        log(`pipeline wait for ${tree}: ${outcome.why} - the rail names a stage "${pipelineName}" does not hold, so the wait is closed`);
        return;
      }
      // The next stage's whole instruction, rendered. A hole that resolves to nothing REFUSES to start the stage
      // (§1.4), so the wait is kept rather than advancing into a prompt the worker cannot act on.
      const values = promptValues ? promptValues({ tree, record, stage, next, observation, wait: claim.wait }) : {};
      const rendered = renderPrompt(next.prompt, values || {});
      if (!rendered.ok) {
        result.refused += 1;
        this.recordPipelineWait(tree, settled.wait || claim.wait);
        log(`pipeline wait for ${tree}: ${outcome.why}, but stage "${next.id}" cannot start — ${rendered.why} (the tree stays on "${stage.id}" and is re-checked)`);
        return;
      }
      // The record keeps the one fact the cap is counted on: a loop crossing is spent HERE, the way `enterStage` spends
      // it on the driver's path, so the next tick sees the edge it just took. `pipelineWait` is dropped with the hop
      // (the spread would carry it forward otherwise, and that is a wait that wakes the same stage forever); the new
      // stage registers its own when its turn ends. There is no stage to move: a tree has no rung, and the row's
      // `pipelineRun.stage` is the driver's.
      const base = stampedRead || this.waitRecordFor(tree) || record || {};
      const moved = { ...base };
      delete moved.pipelineWait;
      if (step.handoff && String(step.handoff.kind || "sequence").trim() === "loop") {
        const key = String(step.handoff.id || "").trim();
        const crossings = { ...(isObject(record.crossings) ? record.crossings : {}) };
        crossings[key] = (Number(crossings[key]) || 0) + 1;
        moved.crossings = crossings;
      }
      if (!this.writeTreeWait(tree, moved)) {
        result.refused += 1;
        return;
      }
      result.advanced += 1;
      const reason = `${pipelineName} · ${stage.id} exited: ${outcome.why}`;
      const text = `${reason}\n\nThe panel has moved this tree to ${pipelineName} · ${next.id} (${next.title || next.id}). ${rendered.text}`;
      const sent = await wake({ tree, thread: claim.wait.thread || null, record: moved, stage: next, text, displayPrompt: `${pipelineName} · ${next.id}: ${outcome.why}`, reason });
      if (sent && sent.ok) {
        result.woke += 1;
        log(`pipeline wait for ${tree}: ${outcome.why} — advanced to "${next.id}" and woke ${sent.job?.id || "the thread"}`);
      } else {
        result.refused += 1;
        log(`pipeline wait for ${tree}: ${outcome.why} — advanced to "${next.id}", but the wake did not start: ${(sent && (sent.error || sent.code)) || "no answer from the reply path"}`);
      }
      return;
    }

    if (!settled.ok) {
      result.refused += 1;
      log(`pipeline wait for ${tree}: ${settled.why}`);
      return;
    }
    if (!settled.wait) {
      result.closed += 1;
      this.recordPipelineWait(tree, null);
      log(`pipeline wait for ${tree}: ${settled.why}`);
      return;
    }
    if (!this.recordPipelineWait(tree, settled.wait)) {
      result.refused += 1;
      return;
    }
    result.rescheduled += 1;
    log(
      `pipeline wait for ${tree}: ${outcome.cannotTell ? "cannot tell" : "nothing yet"} — ${outcome.why || "no answer from the host"}; next check in ${Math.round(settled.wait.every / 60000)} min`,
    );
    if (settled.quiet) {
      // ONE status wake after six quiet hours, so a card that is waiting on a person does not read as dead. It does not
      // advance the stage and it does not reset the backoff: it is a sentence, not a heartbeat.
      const reason = `${pipelineName} · ${stage.id}: nothing from the reviewer in six hours`;
      const next = new Date(now + settled.wait.every).toISOString().slice(11, 16);
      const text = `${reason}. The panel is still re-checking this pull request; the next check is at ${next} UTC. Nothing has arrived that needs an answer, so say exactly that and end the turn — do not poll, and do not merge.`;
      const sent = await wake({ tree, thread: settled.wait.thread || null, record, stage, text, displayPrompt: reason, reason, quiet: true });
      if (sent && sent.ok) result.woke += 1;
      else log(`pipeline wait for ${tree}: the six-hour status wake did not start: ${(sent && (sent.error || sent.code)) || "no answer from the reply path"}`);
    }
  }

  // One due HOLD: the stage's run is either still working or it is not. A live card keeps the hold and nothing else
  // happens (the summary counts it as `held`); a card that ended, or one the store no longer has after a restart, has its
  // hold CLEARED first and only then handed to `advance` — the compare-and-set is what makes two panels, or two ticks of
  // one, advance a settled stage exactly once. Whatever the answer, the hold is gone: a stage whose run has ended is not
  // something to keep holding, and the driver parks a failure on its own pass.
  async checkRunHold({ tree, record, wait }, { now, advance, result, log }) {
    const card = this.get(String(wait.job || ""));
    const live = card ? isLiveJobStatus(card.status) : false;
    if (live) {
      result.held += 1;
      return;
    }
    if (typeof advance !== "function") {
      result.errors.push({ tree, error: "a run hold needs the advance seam — the stage was not advanced" });
      return;
    }
    const cleared = this.clearPipelineHold(tree, { job: wait.job || null, stage: wait.stage, visit: wait.visit ?? null });
    if (!cleared) {
      // Somebody else cleared it (or a newer stage's cut already wrote its own hold): this pass owns nothing.
      result.skipped += 1;
      return;
    }
    const where = `${wait.pipeline ? `${wait.pipeline} · ` : ""}${wait.stage}`;
    let out = null;
    try {
      out = await advance({ tree, record, stage: wait.stage, wait, now });
    } catch (e) {
      out = { ok: false, error: String((e && e.message) || e) };
    }
    if (!out || out.ok !== true) {
      result.refused += 1;
      log(`pipeline hold for ${tree}: ${where} settled, but the advance refused — ${(out && out.error) || "no answer from the advance"}`);
      return;
    }
    if (out.moved) {
      result.advanced += 1;
      log(
        `pipeline hold for ${tree}: ${where} settled — the panel moved the row ${out.from || "(none)"} → ${out.to || out.state || "(none)"}` +
          `${out.state ? ` (${out.state})` : ""}${out.started ? `, started ${out.started}` : ""}`,
      );
      return;
    }
    result.closed += 1;
    log(`pipeline hold for ${tree}: ${where} settled — the row did not move (${out.why || out.state || "no answer from the driver"})`);
  }


  // ---- THE CUT'S PLAN, ASKED WITHOUT CUTTING ----------------------------------------------------
  //
  // `planCut` is the one predicate a plain cut refuses by (no KIND, an unknown word, an implementation at the root),
  // and the line's DRY RUN has to run it or `ok: true` can mean "the cut refuses a beat later" - the measured gap
  // that made the pre-flight answer green for a `KIND implementation` line while the checkout stood on main.
  //
  // The parent is either NAMED by the caller (makeWorktree, which has already resolved the start ref for its own
  // record) or resolved HERE from the same stores the cut reads: the FROM ref in the project's repo, the project's
  // configured turnover branch for its row key, or the checkout's own branch. The resolution is read-only: the
  // turnover branch is NOT materialised from the remote (a dry run must not write), which is the one difference
  // and it cannot change the verdict - both answers name the same branch.
  //
  // @returns {Promise<{cut:boolean, ok:boolean, kind:string|null, refusal?:object, parent:string|null}>}
  async cutPlanFor({ repoDir = "", project = null, from = null, parent = undefined, turnoverKey = null, turnoverBranch = null, mainBranch = null, kind = null, brief = "" } = {}) {
    const mainName = String(mainBranch ?? "").trim() || "main";
    let named = parent;
    if (named === undefined) {
      const pinned = String(from ?? "").trim();
      const turn =
        String(turnoverBranch ?? "").trim() ||
        (project && typeof this.turnoverBranchFor === "function" ? String(this.turnoverBranchFor(project, String(turnoverKey ?? "").trim()) || "").trim() : "");
      let start = null;
      if (pinned) {
        start = await this.namedStartRefOf(repoDir, pinned, { mainBranch: mainName, allowCommit: false });
      } else if (turn) {
        start = await this.turnoverStartRefOf(repoDir, turn, { create: false });
        const landed = start ? await this.turnoverLanded(repoDir, start, mainName) : null;
        if (landed) start = { ref: mainName, name: mainName };
      }
      if (!start) start = await this.startRefOf(repoDir);
      named = branchNameOf(start?.name) || branchNameOf(start?.ref) || null;
    }
    const plan = planCut({ project, parent: named, mainBranch: mainName, kind, brief });
    return { ...plan, parent: named ?? null };
  }

  // THE BRANCH A SHA BELONGS TO (queue row 1051): a `SPAWN FROM <sha>` is refused by name, and the remedy a writer
  // can act on is the branch that sha is on. git's own `--contains` is the fact, read in the project's repo - the
  // same store the cut resolves FROM in. A local branch wins over a remote-tracking one (that is the name a worker
  // can merge into); null when no branch contains it, and then the refusal's own sentence is the whole remedy.
  async branchContainingSha(repoDir, sha) {
    const want = String(sha ?? "").trim();
    if (!repoDir || !want) return null;
    const out = await gitOut(repoDir, ["for-each-ref", `--contains=${want}`, "--format=%(refname:short)", "refs/heads", "refs/remotes"]);
    const names = String(out || "")
      .split(String.fromCharCode(10))
      .map((line) => line.trim())
      .filter(Boolean);
    const local = names.find((name) => !name.includes("/")) || names.find((name) => !/^origin\//.test(name)) || null;
    const pick = local || names[0] || null;
    if (!pick) return null;
    return { branch: pick.replace(/^origin\//, ""), ref: pick, remote: /^origin\//.test(pick) };
  }

  async makeWorktree(repoDir, prompt, { run = null, thread = null, project = null, from = null, remote = null, parent = null, round = false, title = null, phrase = null, name = null, turnoverBranch = null, turnoverKey = null, queueRow = null, rowOnly = false, todos = null, baseKind = null, mainBranch = null, landing = false, preLiftedBy = null, statedKind = null, kindCut = false, stageCut = false, cutBy = null, assistantId = null, remoteWrite = null, skipFreshBase = false } = {}) {
    // The tree is named after the ROW's title when the caller hands one (lib/tree-slug.js `rowTitle`), and after
    // nothing else: a brief's first sentence is prose that can open with "Do not", and naming a tree from it is how a
    // label came to invert its brief (job 91b460ea). A caller holding a title passes it; a cut with no title and no
    // phrase is `agent-<tag>`, which says nothing rather than the opposite.
    //
    // A PHRASE (row 796) outranks it: one camelCase token the assistant wrote on its SPAWN line (`SPAWN AS
    // menuSsoToggle …`), or the row's own title already folded to one by lib/assistant.js. The directory becomes
    // `<phrase>-<tag>` and the branch `wtgui/<phrase>-<tag>` - and a tree cut FROM a turnover branch INHERITS that
    // branch's phrase, so a container and its children read as one family instead of each inventing a name.
    //
    // A NAME from a round (lib/stage-tree-name.js) wins over all of them: a round's trees are one family, and the tag
    // that joins them is the ROUND's, decided once. With a name there is nothing random here, so a re-run at the same
    // visit asks for the same directory and branch instead of a second tree with a `-2` suffix on it.
    const given = isObject(name) && String(name.dir || "").trim() ? namedTree(name) : null;
    // RULE 5: ONE CAMPAIGN, ONE PROJECT. A turnover key belongs to one project, and the project record this cut can
    // read is its OWN - it cannot see that another project already files the key. server.js injects the registry-wide
    // lookup (`campaignOwnerFor`); a bare Jobs built by a test has none and the spawner's own check stands alone.
    // Refused BEFORE any tree or container exists, naming the campaign and the project that owns it.
    const askedCampaign = String(turnoverKey ?? "").trim();
    if (askedCampaign && project && typeof this.campaignOwnerFor === "function") {
      const owner = this.campaignOwnerFor(project, askedCampaign);
      const owned = campaignOwnerRefusal({ key: askedCampaign, owner, project });
      if (owned) {
        // A POLICY REFUSAL (lib/cut-refusal.js): the campaign rule said no, and no tree exists. The code is what the
        // failure is classified by, so this line reads as a refusal on the job and never as a filesystem fault. The
        // sentence is lib/project-turnover.js `campaignOwnerRefusal`, the same one the pre-cut check answers with.
        throw Object.assign(new Error(sentenceOf(owned)), { code: "campaign-owned", reason: owned.reason, remedy: owned.remedy });
      }
    }
    const askedPhrase = String(phrase ?? "").trim();
    const phrased = !given && !phraseRefusal(askedPhrase) ? askedPhrase : "";
    // A phrase that is not one is never dropped in silence at the cut: the SPAWN line and the route refuse it by name
    // before this point, and a caller that reached here with one gets a name from its title AND this line in the log.
    if (!given && askedPhrase && !phrased) this.onLog?.(`cut: the phrase \`${askedPhrase}\` is refused (${phraseRefusal(askedPhrase)}) - the tree is named from its title instead`);
    // A child of a TURNOVER inherits the family's phrase rather than inventing one: the branch the cut is pinned to
    // (`SPAWN FROM <turnover>`, or the project's own turnover branch this cut starts on) carries the phrase in its
    // name, and reading it back is what makes a container and its children read as one family. A legacy branch whose
    // tail is not a phrase answers "", so its children keep whatever title the caller handed them.
    const inherited = !given && !phrased ? phraseOfBranch(from) || phraseOfBranch(turnoverBranch) : "";
    const slug = phrased || inherited || treeSlug(String(title ?? "").trim());
    // A tree named from a phrase is named for good (lib/tree-names.js `autoNameRefusal`): the session title has
    // nothing to add to a name the work was given at its cut.
    const settledName = Boolean(phrased || inherited);
    let tag = given ? tagOf(given.branch) || tagOf(given.dir) : randomUUID().slice(0, 6);
    let branch = given ? given.branch : `wtgui/${slug}-${tag}`;
    let treePath = given ? path.join(repoDir, ".worktrees", given.dir) : path.join(repoDir, ".worktrees", `${slug}-${tag}`);
    // A name that already stands ON THE REMOTE (with a PR opened on it, later closed) is not a fresh name: `git
    // worktree add -b` would make a LOCAL branch of the same name, and the board's PR lookup, matching by branch
    // name, then hands this new tree the dead PR's number (measured: a tree cut onto a closed PR's head read that
    // PR's number on a live row). The cut takes a fresh tag instead. A branch that already exists LOCALLY is the
    // same answer for a new tree: the tag is the tree's identity, and a second stone costs one more UUID. A NAMED
    // tree is the round's name and is reused by design, so the retry is only for the unnamed cut.
    if (!given) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const localTaken = await gitOut(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
        if (localTaken === null && !(await branchOnRemote(repoDir, branch))) break;
        tag = randomUUID().slice(0, 6);
        branch = `wtgui/${slug}-${tag}`;
        treePath = path.join(repoDir, ".worktrees", `${slug}-${tag}`);
      }
    }
    // The cut is the only moment the parent is knowable, so the ref rides the command instead of being resolved
    // afterwards (afterwards there is nothing left to resolve — `worktree add` leaves no record of its start point).
    // A fan-out's `from` wins over everything: it is the block's base (or, for `SPAWN FROM`, the parent the caller
    // named), and a lane cut from anything else would not share the commit its siblings were cut from. `remote` is the
    // round's parent ref (`main`): the parent tree is cut from `origin/main`, and a project with no such remote falls
    // back to the checkout's own ref.
    const pinned = String(from ?? "").trim();
    const asked = String(remote ?? "").trim();
    const turn = String(turnoverBranch ?? "").trim();
    // THE THIRD BASE-REF KIND (lib/turnover-base.js): the reader selected "local turnover branch - ask if none
    // exist" for this project, so the parent is the branch the resolver FINDS, not a name in a file. It is resolved
    // BEFORE anything is cut, and a repository with no branch that passes all three tests REFUSES the cut and asks
    // the reader: falling back to the checkout's branch is precisely the silent cut-from-main this option exists to
    // prevent. A pinned `from` or a round's remote ref still wins - those cuts name their commit.
    const kind = String(baseKind ?? "").trim();
    const localTurnover = kind === TURNOVER_BASE_KIND && !pinned && !asked;
    const localStart = localTurnover ? await resolveTurnoverBase({ repoDir, mainBranch: String(mainBranch ?? "").trim() || "main" }) : null;
    if (localTurnover && !localStart.ok) {
      // The question is raised where a reader can see it (server.js points `askReader` at the assistant's alerts);
      // the throw is what stops the cut. Both, because the alert is the card and the error is what the caller's
      // failed-line record quotes.
      try {
        this.askReader?.(localStart.question);
      } catch {
        /* a card that could not be raised must not turn the refusal into something else */
      }
      // A POLICY REFUSAL: the project selected "ask if none exist", no local branch passes the three tests, and the
      // cut refuses rather than falling back to main. The sentence already says nothing was cut.
      throw Object.assign(new Error(localStart.question?.detail || `no local turnover branch to cut from in ${repoDir}`), { code: "turnover-base" });
    }
    // A project that NAMES its turnover branch is cut from it, even when the checkout is parked on master. The
    // fan-out base and a round's parent ref still win: those cuts are pinned to a commit by their caller, and a lane
    // that started anywhere else would not share the commit its siblings were cut from.
    const mainBranchName = String(mainBranch ?? "").trim() || "main";
    const turnoverStart = !pinned && !asked && !localStart && turn ? await this.turnoverStartRefOf(repoDir, turn) : null;
    // A LANDED TURNOVER BRANCH IS NOT A CONTAINER ANY MORE. Its tip is already on main (a merge, a rebase landing, a
    // fast-forward), so cutting a child from it starts the child on a commit main has left behind - the trap that put
    // three children on a dead branch on 2026-11-28. `git merge-base --is-ancestor` is the fact, not the branch's
    // name or an old PR's state: when it holds, this cut starts from MAIN, and the log says which branch was skipped
    // and why. A branch main has never seen keeps the behaviour it had (the children stack on it).
    const turnoverLanded = turnoverStart ? await this.turnoverLanded(repoDir, turnoverStart, mainBranchName) : null;
    if (turnoverLanded) {
      this.onLog(
        `cut: ${repoDir} names the turnover branch ${turn}, but it is already landed on ${turnoverLanded.mainRef} - cutting from ${turnoverLanded.mainRef} instead of a dead branch`,
      );
    }
    // `name` is the LOCAL branch a reader knows: `remoteStartRefOf` answers `origin/main`, which is the right commit
    // but not a branch to hang a chart row under or to tell a worker to roll into.
    const freshStart = turnoverLanded
      ? { ...(await this.remoteStartRefOf(repoDir, mainBranchName)), name: mainBranchName }
      : turnoverStart || (await this.startRefOf(repoDir));
    let start = pinned
      ? await this.namedStartRefOf(repoDir, pinned, { mainBranch: mainBranchName, allowCommit: !kindCut })
      : asked
        ? await this.remoteStartRefOf(repoDir, asked)
        : localStart?.ok
          ? { ref: localStart.branch, sha: localStart.sha, name: localStart.branch, turnover: true, remote: Boolean(localStart.remote), how: `the local turnover branch ${localStart.branch}` }
          : freshStart;
    if (turn && !pinned && !asked && !localStart && !turnoverStart) {
      this.onLog(`cut: ${repoDir} names the turnover branch ${turn}, but no local or remote branch carries it - cutting from the checkout's own ref instead`);
    }
    // The branch the tree is cut FROM, for the record. A fan-out's `from` is a sha and a pipeline stage's `from` is
    // the round's frozen commit, so the ref alone would name no branch: `parent` is the branch the caller KNOWS the
    // commit came from, and it is what the worktree chart nests the tree under (lib/parents.js). A turnover start and
    // a `SPAWN FROM <ref>` carry their own name, because the checkout may have had to materialise a local branch from
    // a remote ref first and because the name the caller wrote is the parentage the chart has to show.
    //
    // `round: true` is the cut that STARTS a pipeline round, and it names NO chart parent: a round is cut from
    // `origin/main`, a remote-tracking ref that is nobody's local branch, and the picture is the round's own row
    // BESIDE main with its stage trees under it (docs/task-pipeline.md). Taking the resolved ref as the name is what
    // nested every round under the checkout's `main` row. An ordinary cut still takes the checkout's own branch: that
    // name is what `branchLandingLine` reads to say "push it and open a pull request".
    // The parent the cut starts from, as a NAME. A remote-tracking main (`origin/main`) is recorded as `main`: that is
    // the branch the landing paragraph names, the chart draws the tree beside, and the root rule reads (item 3).
    let named = branchNameOf(parent) || start.name || (round ? null : branchNameOf(start.ref));
    // THE KIND, VALIDATED AND NEVER INFERRED (lib/branch-kind.js `planCut`). A PLAIN cut is the reader's or the
    // assistant's own and must state a kind. A PINNED cut from a fan-out or a round is the pipeline's own and asks no
    // kind question - EXCEPT a SPAWN the caller pinned to a named ref (`kindCut`), which is a person's cut.
    //
    // A STAGE CUT (`stageCut`, lib/assistant/queue-ops.js `cutPipelineTree`) is the pipeline's own workspace for a
    // lane, a join or a chain stage: it is cut by the panel out of a driver's request, its branch lands through the
    // round's assembly or the join's merge and never by a pull request of its own, and it records no kind - the record
    // a pinned lane cut has always written (`kind: null`). It therefore asks no kind question EVEN WHEN IT CARRIES NO
    // BASE, which is the one cut that cannot name one: the first lane of a fan-out that starts at a pipeline has no
    // block base yet - its cut is what supplies it (lib/task-pipeline-drive.js). Reading "unpinned" as "a person's
    // SPAWN" refused that cut with `kind-missing` and parked the row, while every later lane (pinned to the base) ran.
    const plain = !round && !given && !stageCut && (kindCut || (!pinned && !asked));
    // ONE PREDICATE, the dry run's too: `cutPlanFor` (above) is what makeWorktree refuses by and what
    // lib/assistant.js `spawnLineCheck` asks before the line is written, so a green pre-flight cannot mean the cut
    // then refuses. The parent is the one this cut has just resolved, handed in rather than re-derived.
    let cutKind = plain ? await this.cutPlanFor({ project, parent: named, mainBranch, kind: statedKind, brief: prompt }) : { kind: null, localOnly: false, why: "" };
    // THE REFUSAL, BEFORE ANYTHING EXISTS. `planCut` answers with the sentence and its remedies; nothing is cut, and the
    // caller turns this into the line's refusal (a SPAWN card) rather than a failed run.
    if (cutKind.ok === false) {
      throw Object.assign(new Error(cutKind.refusal.message), {
        code: cutKind.refusal.code,
        reason: cutKind.refusal.message,
        remedy: cutKind.refusal.remedy,
      });
    }
    // A FRESH BASE BEFORE A CUT FROM MAIN (reader decision 2026-12-01, item 2). The cut starts where the project's
    // main meets its upstream: clean and behind and it is fast-forwarded, dirty or diverged and the reader is asked
    // with three routes - stash and fast-forward, cut from the remote, or cancel. Only a plain cut from the root takes
    // this step: a cut pinned to a turnover branch has its own parent and nothing to fetch.
    // WHAT THE FETCH SPENT, so a cut that later dies at the checkout can say how much of the 90 s the fetch took
    // (queue row 1468). The fetch has its own 25,000 ms ceiling (lib/cut-ceiling.js), and until this was timed the one
    // line it wrote on failure said it had failed but not what it had cost - the 25 s of a starved cut's two minutes
    // was invisible in the record.
    let freshSpentMs = 0;
    // A CUT AN ANSWER RESTARTED SETTLES THE QUESTION IT ANSWERED (queue row 1750). `skipFreshBase` is set by the one
    // resume that answers the fresh-base card (server.js's `requestFreshBase` resume), so this cut IS the answer
    // arriving: the question it belonged to is over, and its row on the approvals read leaves in the same breath
    // rather than waiting out the store's decision map.
    if (skipFreshBase === true) this.settleCutAsks({ project, row: queueRow, why: "the answered cut restarted" });
    if (plain && !skipFreshBase && rootBranchName(named, mainBranchName)) {
      // THE READER'S ANSWER IS THE BASE, NOT A SECOND QUESTION (DMR-45335). A checkout the reader already answered
      // `cut-from-remote` for is cut from the remote's tip, and the freshness read is not run again: it would see the
      // same behind-and-untracked checkout and raise the same card under a NEW permission id, which is the loop this
      // branch ends. The grant is keyed by the project and the checkout (lib/fresh-base.js), so the replay of an owed
      // SPAWN and a row's restarted cut both find the one answer. A checkout whose main has MOVED since is not
      // answered by it: `freshBaseGrantHolds` compares the tip the reader was shown.
      let granted = null;
      const grantProject = project || freshAskProjectFor(repoDir);
      const grant = freshBaseGrantFor({ project: grantProject, repoDir });
      if (grant && (await freshBaseGrantHolds(grant, { repoDir, branch: mainBranchName }))) {
        const tip = await remoteTipForCut({ repoDir, branch: mainBranchName, remote: grant.remote || remote || null });
        if (tip.ok) {
          granted = tip;
          start = { ref: tip.ref, sha: tip.sha, name: mainBranchName, remote: true, how: `the reader's cut-from-remote answer for ${tip.ref}` };
          named = mainBranchName;
          this.onLog(`cut: ${repoDir} is the checkout the reader answered cut-from-remote for - cutting from ${tip.ref} without touching the worktree`);
        } else {
          // The remote cannot answer: fall back to the ordinary read rather than cutting this checkout's stale tip
          // in silence. A fetch that fails is not a reason to guess.
          this.onLog(`cut: the cut-from-remote grant for ${repoDir} could not resolve the remote (${tip.why}) - reading the checkout again`);
        }
      }
      const freshStarted = Date.now();
      const fresh = granted ? null : await freshBaseForCut({ repoDir, mainBranch: mainBranchName, remote: remote || null, project });
      freshSpentMs = fresh ? Date.now() - freshStarted : 0;
      if (fresh?.action === "ff") {
        this.onLog(
          `cut: ${repoDir} was ${fresh.behind} commit${fresh.behind === 1 ? "" : "s"} behind ${fresh.upstream} - fast-forwarded to ${String(fresh.sha).slice(0, 8)} before the cut`,
        );
        start = { ref: mainBranchName, sha: fresh.sha, name: mainBranchName, remote: false, how: `a clean fast-forward to ${fresh.upstream}` };
        named = mainBranchName;
      } else if (fresh?.action === "ask") {
        // THE PERMISSION CARD, and it is the row's continuation: the queue row parks on the record (lib/turnover-ask.js
        // `resumeRowAfterAsk` after the answer), so an answered card restarts the SAME cut. Nothing has been cut and no
        // run exists, which is why this is not a failed run.
        // THE CARD'S OWN WORDS (queue row 1684): the title names the BASE question, not the guard's push sentence -
        // the dock drew this ask through the push head and the reader read it as a stash about to happen in their
        // checkout. The comparison's finding rides `why` on the record and in the thrown message, never the head.
        const title = freshBaseAskTitle({ project });
        let request = null;
        try {
          request = await this.requestFreshBase?.({
            project,
            row: Number(queueRow) > 0 ? Number(queueRow) : null,
            // WHOSE ROW IT IS: the record's answer restarts this assistant's queue row and no other queue's row with
            // the same number (lib/turnover-ask.js `rowScope`). Absent for a cut that named no assistant.
            assistantId: String(assistantId ?? "").trim() || null,
            branch: fresh.branch,
            upstream: fresh.upstream,
            behind: fresh.behind,
            ahead: fresh.ahead,
            dirty: fresh.dirty,
            files: fresh.files,
            why: fresh.why,
            prompt,
            todos: Array.isArray(todos) ? todos : [],
            kind: statedKind || null,
            from: pinned || null,
            phrase: phrased || inherited || null,
            title: String(title ?? "").trim() || null,
            // A `ROW <id>` cut links its row and files under no campaign key; the answer must home this cut to
            // `rowId`, not to `taskId`, so the restarted cut is the same shape as the one that asked (queue row 891).
            rowOnly: rowOnly === true,
          });
        } catch (e) {
          this.onLog(`cut: the fresh-base question for ${project} could not be raised (${String((e && e.message) || e)})`);
        }
        const card = String(request?.id || "").trim();
        // THE QUESTION IS A CARD ON THE APPROVALS READ (queue row 1750). The record's own facts are remembered here,
        // with the two commits the reader is choosing between and the row this park is about, because lib/jobs.js
        // `cutAskCards` is what `GET /api/approvals` now carries: the same id the answer route addresses.
        this.rememberCutAsk({
          card,
          kind: "fresh-base",
          project,
          checkout: repoDir,
          branch: fresh.branch,
          upstream: fresh.upstream,
          remote: fresh.remote || "",
          baseSha: fresh.remoteSha || "",
          branchSha: fresh.localSha || "",
          behind: fresh.behind,
          ahead: fresh.ahead,
          dirty: fresh.dirty,
          files: Array.isArray(fresh.files) ? fresh.files : [],
          why: fresh.why,
          title: String(request?.title || title || "").trim() || freshBaseAskTitle({ project }),
          question: `before cutting from ${fresh.branch || "main"} in ${project || "this project"}: compare ${repoDir} with ${fresh.upstream || "its upstream"}`,
          description: freshBaseAskBody({
            why: fresh.why,
            checkout: repoDir,
            branch: fresh.branch,
            branchSha: fresh.localSha,
            upstream: fresh.upstream,
            baseSha: fresh.remoteSha,
            behind: fresh.behind,
            ahead: fresh.ahead,
            dirty: fresh.dirty,
            files: fresh.files,
            choices: FRESH_BASE_CHOICES,
            row: Number(queueRow) > 0 ? Number(queueRow) : null,
          }),
          choices: FRESH_BASE_CHOICES,
          timeoutSeconds: request?.timeoutSeconds,
          deadline: request?.deadline,
          row: queueRow,
          assistantId,
        });
        const err = new Error(
          `main is not fresh for this cut: ${fresh.why}. ${FRESH_BASE_LABELS["stash-ff"]}, ${FRESH_BASE_LABELS["cut-from-remote"]}, or cancel` +
            `${card ? ` - the question is on the panel's permission card (${card})` : " - the question could not be raised, so a hand has to answer it"}.`,
        );
        err.code = FRESH_BASE_ASK_CODE;
        err.asked = {
          requestId: card || null,
          card: card || null,
          title,
          why: fresh.why,
          project: project || null,
          branch: fresh.branch || null,
          upstream: fresh.upstream || null,
          // THE TWO COMMITS, on the ask itself: the row's reason and the SPAWN debt it parks name the same question
          // the card does, and a reader rebuilding it from the record does not have to read the repository again.
          baseSha: fresh.remoteSha || null,
          branchSha: fresh.localSha || null,
          behind: fresh.behind,
          ahead: fresh.ahead,
          dirty: fresh.dirty,
          files: Array.isArray(fresh.files) ? fresh.files : [],
          choices: FRESH_BASE_CHOICES,
          row: Number(queueRow) > 0 ? Number(queueRow) : null,
          prompt,
          todos: Array.isArray(todos) ? todos.map(String) : [],
          kind: statedKind || null,
          from: pinned || null,
          phrase: phrased || inherited || null,
        };
        throw err;
      } else if (fresh?.action === "skip") {
        // THE FETCH'S OWN CEILING, WITH WHAT IT SPENT (queue row 1468): its share of the cut's budget is
        // 25,000 ms, and a fetch that spent all of it is the first 25 s of a starved cut's two minutes. Saying so here
        // is what makes the cut's record add up when the checkout then dies - the failing minutes logged only that the
        // fetch had failed.
        this.onLog(
          `cut: no fresh-base check for ${repoDir} (${fresh.why}) - it spent ${msText(freshSpentMs)} of its ${msText(FETCH_CEILING_MS)} ceiling, so this cut goes on from the base the checkout has`,
        );
      }
    }
    // THE TURNOVER CONTAINER IS THE TREE (item 5). A stated `KIND turnover` does not cut a child of anything: it cuts
    // the feature's container itself, from the project's base, under the project's turnover policy, and the worker
    // works ON it. It is registered under the project's turnover list and named in the family, and it may gain
    // children at any time - there is no one-off kind and no shape that forbids a later child.
    let cutContainer = null;
    if (plain && cutKind.kind === "turnover") {
      const featureKey = String(turnoverKey ?? "").trim();
      // A CONTAINER BRANCH NAMED ON THE CUT IS THE ANSWER, not a question: the reader (or the call that stands in for
      // them) has already said which turnover branch this tree is, so the project's policy has nothing left to ask.
      //
      // ONE FUNCTION PLANS IT AND MEASURES IT (queue row 1794). `containerPlanFor` resolves the branch in the cut's own
      // order (the branch named for this cut, then the feature key's plan, then a fresh name), measures whether it has
      // already landed - on this checkout OR on the remote-tracking ref - and answers whether the project's list still
      // names it. The pre-flight (`Assistant#cutContainerCheck` -> `turnoverContainerCheck`) calls the same method with
      // the same arguments, so the check and the cut cannot answer differently: measured 2027-01-01 11:41Z, `ok` from
      // the check and a refusal thirteen seconds later at the cut.
      const container = await this.containerPlanFor({
        project,
        key: featureKey,
        phrase: phrased || inherited || String(title ?? "").trim(),
        namedBranch: String(turnoverBranch ?? "").trim(),
        mainBranch: mainBranchName,
        repoDir,
      });
      let feature = container?.plan || null;
      if (!container || (container.action === "refuse" && !feature)) {
        throw Object.assign(new Error("this project cannot plan a turnover branch, so a KIND turnover cut cannot name the container it makes"), {
          code: "turnover-policy",
        });
      }
      if (feature?.ok === false) throw Object.assign(new Error(feature.error), { code: "turnover-policy" });
      if (!feature) {
        // THE NAMED CONTAINER: the project (or the line) already said which branch this tree stands on, so there is no
        // plan to read and no policy to ask - only the branch and its landing, which `containerPlanFor` measured.
        feature = { ok: true, action: container.action || "cut", branch: container.branch, key: container.key, policy: container.policy || "named", existing: false, why: `the cut stands on \`${container.branch}\`` };
      }
      // A LANDED BRANCH IS NOT A CONTAINER ANY MORE (item 5, and the trap that put three children on a dead branch).
      // A key whose branch main already carries would stand the worker on a tip main has left behind, so the cut is
      // refused by name - now with the ACT that clears it (delete the branch on the remote), and with the project's
      // record measured rather than assumed, because the old sentence sent the operator to a field that was already
      // empty (queue row 1794).
      //
      // ONE MEASUREMENT AND ONE SENTENCE (queue row 1764). `landedTurnoverBranch` is the read the pre-flight also
      // makes, and `turnoverLandedRefusal` is the sentence it also answers with, chosen by `cutRefusalFor` - the
      // function that decides which reason is the answer on both doors.
      const landedContainer = container.landed;
      const containerRefusal = cutRefusalFor({
        container: landedContainer
          ? turnoverLandedRefusal({
              name: landedContainer.name,
              mainRef: landedContainer.mainRef,
              key: featureKey,
              where: landedContainer.where,
              recorded: container.recorded,
            })
          : null,
      });
      if (containerRefusal) {
        throw Object.assign(new Error(sentenceOf(containerRefusal)), {
          code: containerRefusal.code,
          reason: containerRefusal.reason,
          remedy: containerRefusal.remedy,
        });
      }
      // THE PROJECT'S POLICY STILL ASKS. `ask` and `one-per-feature` put a new turnover branch on the permission card -
      // that is the one-per-feature ask, kept for a feature that starts with children (and answered for a lone
      // turnover the same way). `free` cuts at once. The card resumes the SAME row, and its answer cuts the container
      // and restarts the cut that asked.
      if (feature.action === "ask") {
        let request = null;
        try {
          request = await this.requestTurnoverBranch?.({
            project,
            key: featureKey,
            branch: feature.branch,
            // THE TREE THIS QUESTION IS ABOUT. The answer cuts it, the debt the line wrote names it, and the worker the
            // answer starts stands on it: one path, computed by the same helper the cut uses, so the three cannot
            // disagree about which directory the feature stands in.
            tree: turnoverTreePath(repoDir, feature.branch) || null,
            policy: feature.policy,
            why: feature.why,
            prompt,
            row: queueRow,
            // WHOSE ROW IT IS: the answer restarts the asking assistant's row, never the first queue that happens to
            // number a row the same (lib/turnover-ask.js `rowScope`).
            assistantId: String(assistantId ?? "").trim() || null,
            // A `ROW <id>` cut links its row without filing under `task <id>`, so the answer has to restart the SAME
            // shape: without this the resumed line would carry the campaign key the token exists to leave alone.
            rowOnly: rowOnly === true,
            todos: Array.isArray(todos) ? todos : [],
            // THE ASK'S OWN CUT: the restarted row must state the same kind and parent, because a restarted spec
            // without a KIND is refused by name and a restart onto another branch would be a different tree.
            kind: "turnover",
            from: pinned || null,
            phrase: phrased || inherited || null,
          });
        } catch (e) {
          this.onLog(`cut: the turnover question for ${project} could not be raised (${String((e && e.message) || e)})`);
        }
        const card = String(request?.id || "").trim();
        // THE TURNOVER QUESTION IS A CARD ON THE APPROVALS READ TOO (queue row 1750): same defect, same seam. A row
        // parked on "may this cut make the feature's turnover branch" answers on the same id, so the read carries it
        // beside the fresh-base question rather than leaving one of the two cuts invisible.
        this.rememberCutAsk({
          card,
          kind: "turnover",
          project,
          checkout: repoDir,
          branch: feature.branch || "",
          upstream: "",
          remote: "",
          why: feature.why || "",
          title: String(request?.title || "").trim() || `${project || "this project"}: new turnover branch ${feature.branch || ""}`.trim(),
          question: `add the feature's turnover branch ${feature.branch || ""} to ${project || "this project"}${featureKey ? ` (key ${featureKey})` : ""}`,
          description: String(request?.description || "").trim(),
          choices: Array.isArray(request?.allowed) && request.allowed.length ? request.allowed : ["once", "deny"],
          timeoutSeconds: request?.timeoutSeconds,
          deadline: request?.deadline,
          row: queueRow,
          assistantId,
        });
        const err = new Error(
          `this is a KIND turnover cut, so it needs the feature's turnover branch${feature.branch ? ` \`${feature.branch}\`` : ""} - ` +
            `the project's turnover policy (${feature.policy}) asks you first${card ? `; the question is on the panel's permission card (${card})` : ""}. ` +
            (card ? "The row is parked on that card, naming it: answer it and the same row is cut from that branch." : "The question could not be raised, so the row is parked for a hand to answer."),
        );
        err.code = TURNOVER_ASK_CODE;
        err.asked = {
          policy: feature.policy || null,
          branch: feature.branch || null,
          // The directory the answer will stand the feature in, on the question itself: the debt a SPAWN FROM wrote
          // records it while the question is still pending, so no successful cut can be treeless.
          tree: turnoverTreePath(repoDir, feature.branch) || null,
          key: featureKey || null,
          project: project || null,
          requestId: card || null,
          card: card || null,
          title: String(request?.title || "").trim() || `${project || "this project"}: new turnover branch ${feature.branch || ""}`.trim(),
          why: feature.why || "",
          prompt,
          row: Number(queueRow) > 0 ? Number(queueRow) : null,
          todos: Array.isArray(todos) ? todos.map(String) : [],
          kind: "turnover",
          from: pinned || null,
          phrase: phrased || inherited || null,
        };
        throw err;
      }
      const baseName = named || mainBranchName;
      const madeContainer = await this.cutTurnoverTreeFor({ repoDir, project, branch: feature.branch, base: baseName, mainBranch, key: featureKey, cutBy: cutBy || null });
      if (!madeContainer.ok) {
        // A refusal the container's own rule raised (the campaign belongs to another project) is worded as a refusal;
        // only a real failure to make the tree keeps the sentence that names what git could not do.
        if (madeContainer.refused) throw Object.assign(new Error(refusedLine(madeContainer.error)), { code: madeContainer.code || "campaign-owned" });
        throw new Error(`could not cut the feature's turnover tree ${feature.branch}: ${madeContainer.error}`);
      }
      // THE REGISTRY: one entry per key, written when the container was really cut. A `reuse` is already on the list.
      if (feature.action === "cut" && typeof this.rememberTurnoverFor === "function") {
        try {
          await this.rememberTurnoverFor(project, madeContainer.branch, featureKey);
        } catch (e) {
          this.onLog(`cut: the container ${madeContainer.branch} was cut, but the project's turnover list did not take it (${String((e && e.message) || e)})`);
        }
      }
      // THE CONTAINER IS ON DISK BEFORE THIS LINE, so a scanner that refuses to take it must not leave a tree with no
      // job and no owner (queue row 1799): the error carries what this cut made, and the failure path in `create` puts
      // it on the record so the SPAWN door above removes it in the same breath.
      try {
        await this.adoptTree?.(project, madeContainer.path);
      } catch (err) {
        if (err && typeof err === "object" && !err.cutTree) {
          err.cutTree = madeContainer.path;
          err.cutBranch = madeContainer.branch;
        }
        throw err;
      }
      return {
        branch: madeContainer.branch,
        path: madeContainer.path,
        startRef: start.ref,
        startSha: madeContainer.sha || start.sha,
        parentName: baseName,
        turnover: { name: madeContainer.branch, remote: false },
        baseKind: localStart?.ok ? TURNOVER_BASE_KIND : null,
        container: { branch: madeContainer.branch, path: madeContainer.path, reused: madeContainer.reused === true },
        kind: "turnover",
        localOnly: false,
        kindWhy: `KIND turnover - the feature container itself${featureKey ? ` under ${featureKey}` : ""}, cut from ${baseName}`,
        reused: madeContainer.reused === true,
      };
    }
    // A NAMED tree that is already there IS this cut's tree. A round re-run at the same visit asks for the same
    // directory and branch (lib/stage-tree-name.js is pure), so the second ask finds the first one's tree: adopting it
    // is what makes the name a name rather than a name plus `-2`. A directory holding anything else is refused here,
    // by git's own rule, instead of a second tree being cut beside work that is not this round's.
    if (given && existsSync(treePath)) {
      let there = null;
      try {
        const { stdout: on } = await panelChildren.exec("panel", "git", ["-C", treePath, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 15_000, kind: "git" });
        const { stdout: at } = await panelChildren.exec("panel", "git", ["-C", treePath, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { timeout: 15_000, kind: "git" });
        there = { branch: String(on || "").trim(), sha: String(at || "").trim().toLowerCase() || null };
      } catch {
        there = null;
      }
      if (!there || there.branch !== branch) {
        throw new Error(
          `${treePath} is already there and holds ${there ? `branch ${there.branch}` : "something that is not a worktree"}, not ${branch} - the round's name for this visit is taken by another tree`,
        );
      }
      return { branch, path: treePath.replace(/\\/g, "/").replace(/\/+$/, ""), startRef: start.ref, startSha: there.sha, parentName: named, reused: true, turnover: start.turnover ? { name: start.name, remote: start.remote === true } : null };
    }
    // Written down BEFORE the directory exists, so the naming ledger holds the record that THIS run cut this
    // tree — and therefore that this run, and only this run, may give it its one name. After `git worktree add`
    // a discovery pass (or a second run started at the same moment) can see the directory first; a tree the
    // scanner records before this is a tree it calls seeded, and a seeded tree's name is fixed.
    //
    // A NAMED tree is the exception, and deliberately: its name was settled before the cut (it says which stage and
    // which visit), so no run may give it another one. The auto-rename path refuses a tree with no cut record, which
    // is exactly the guard a round tree needs.
    if (!given) {
      try {
        this.naming?.cut?.({ repoDir, path: treePath.replace(/\\/g, "/"), branch, tag, run, thread, project, phrase: phrased || inherited || null, phrased: settledName });
      } catch {
        /* the ledger is a guard, not the run: a cut it could not write is a tree nobody renames, not a failed cut */
      }
    }
    // The start ref is passed explicitly: `git worktree add -b <branch> <path>` with no start ref silently uses
    // HEAD and forgets it, and a sha is passed too when the checkout is parked on a detached HEAD.
    const args = ["-C", repoDir, "worktree", "add", "-b", branch, treePath];
    // A ref is passed whenever there is one — a branch, or a sha (a detached HEAD, and every fan-out lane). The old
    // form dropped a sha and let `worktree add` use HEAD, which is the same commit only when HEAD IS the base; a lane
    // cut from the block's base must name it, or it silently starts wherever the checkout happens to be.
    if (start.ref) args.push(start.ref);
    const checkoutStarted = Date.now();
    // WHICH CEILING THIS REPO NEEDS (queue row 1786): a remote carrying a blob filter makes the checkout materialise
    // every blob over the network, so it asks for the fuller share of the cut's budget; a full clone keeps 45,000 ms.
    const ceiling = await checkoutCeilingForRepo(repoDir, gitOut);
    try {
      // THE CHECKOUT'S OWN CEILING (queue row 1468, and the repo's shape's since queue row 1786). It was 90,000 ms
      // here and at two other call sites, as if it were a fact about git; it is a share of the cut's budget
      // (lib/cut-ceiling.js), and the number there is 45,000 ms for a full clone - three to four times the heaviest
      // checkout the instrument reproduces - with 115,000 ms for a partial clone, whose measured floor is 44,370 ms.
      await panelChildren.exec("panel", "git", args, { timeout: ceiling.ceilingMs, kind: "git" });
    } catch (e) {
      // No tree, so no cut to record: hand the entry back rather than leaving the ledger claiming a directory
      // that was never made (a retry of the same prompt would carry a different tag anyway).
      try {
        this.naming?.release?.({ repoDir, path: treePath.replace(/\\/g, "/"), tag, run });
      } catch {
        /* nothing to do with a ledger write that failed */
      }
      // AND NOTHING LEFT ON DISK (queue row 1468). A killed `git worktree add` leaves a tree git still registers, a
      // `locked initializing` record and a branch at the commit it was cut from - and when the checkout had finished
      // before the kill, that tree is clean with no commit of its own, which is the shape the spawn check refuses as
      // "already finished". The panel removes what its own cut made before the next attempt can read it.
      // `discardHalfCut` is INJECTED by server.js: this file cannot import lib/worktree-remove.js, because that module
      // reads this one for `isLiveJobStatus`. A bare Jobs (a test, the instrument) has none and the cut still fails
      // with the phase sentence - it just leaves the directory where it always did.
      let cleanup = null;
      if (typeof this.discardHalfCut === "function") {
        try {
          // `createdBranch` is true because this add was started with `-b`: the branch is either the one it made or a
          // dead one at the same commit. A branch standing in ANOTHER tree is protected by git itself, which refuses
          // to delete a checked-out branch, and the tip check in `discardHalfCutTree` keeps every branch that carries
          // a commit of its own.
          cleanup = await this.discardHalfCut({ repoDir, target: treePath, branch, startSha: start.sha, createdBranch: true });
        } catch (err) {
          cleanup = { ok: false, error: String((err && err.message) || err), sentence: "what the failed cut left behind could not be checked" };
        }
      }
      throw cutCeilingError(e, { elapsed: Date.now() - checkoutStarted, spent: { fetchMs: freshSpentMs }, partialClone: ceiling.partialClone, cleanup });
    }
    const made = { branch, path: treePath.replace(/\\/g, "/").replace(/\/+$/, ""), startRef: start.ref, startSha: start.sha, parentName: named, turnover: start.turnover ? { name: start.name, remote: start.remote === true } : null, baseKind: localStart?.ok ? TURNOVER_BASE_KIND : null, container: cutContainer };
    // No pipeline is written at the cut: a tree carries none, and the task that put it here carries its stage
    // sequence as `pipelineRun` on its queue row.
    // Written down before the run is posted: a restart, a rename or a roll-up months later all read this record, and
    // nothing else can reconstruct it. A book that is absent (a Jobs built by a test) simply keeps no record.
    if (this.parents && typeof this.parents.record === "function") {
      try {
        made.parent = this.parents.record({ project, branch, path: made.path, startRef: start.ref, startSha: start.sha, parentName: named, refNamesLocalBranch: !start.remote, by: `the panel (cut from ${start.how})` });
      } catch {
        /* a book that cannot be written must not stop the tree being cut */
      }
    }
    // The same fact in the tree's own book (lib/jobs.js `rememberParent`): the landing paragraph asks it without a
    // project in hand, and a Jobs built by a test has no ParentBook injected at all. The KIND rides the same record,
    // so one lookup answers both "what was it cut from" and "may it push". A cut the reader asked to land on the
    // remote is recorded lifted, with the row that asked beside it.
    const startName = made.parentName;
    // A cut made with `landing: true` records `lifted: true`, and that is NOT a push grant on its own: `preLiftedBy`
    // names the QUEUE ROW that made the cut carry the answer (a SPAWN whose line named a task id), and
    // lib/push-permissions.js `readerLifted` reads a lifted record carrying that field as the panel's line, never the
    // reader's. A person's lift at /api/worktree/kind-lift writes no preLiftedBy at all. Only a local-only kind can be
    // lifted - a turnover TREE never was local only.
    const lifted = Boolean(cutKind.localOnly && landing === true);
    // A CUT that is not pre-lifted still carries its own record: `landing: true` with no row beside it is the reader's
    // own line, and the record reads as the person's answer. A STATED kind is the row's own word and is never lifted by
    // this rule - a row that says research means research.
    // THE KIND IS ALWAYS STATED NOW, so there is no inference to lift: `landing: true` (a SPAWN that names a queue row)
    // is the one pre-lift a cut carries, and it names the row it came from. A line's own word is never overridden.
    const liftedNow = lifted;
    const liftedReason = lifted ? preLiftedBy : null;
    if (startName && startName !== branch) {
      try {
        await this.rememberParent(made.path, branch, startName, {
          kind: cutKind.kind,
          // THE LINE STATED IT. `statedKind` is the word, and `inferredKind` is always absent now: nothing is derived at
          // a cut. A record with `statedKind: null` is one written before this rule, and the backfill reads those.
          statedKind: cutKind.stated ? cutKind.kind : null,
          inferredKind: null,
          localOnly: Boolean(cutKind.localOnly),
          by: cutBy || `the panel (cut from ${start.how})`,
          lifted: liftedNow,
          preLiftedBy: liftedNow ? liftedReason : null,
          // THIS CUT MAKES A CHILD: it may record research or implementation, never turnover (lib/jobs.js `rememberParent`).
          container: false,
        });
      } catch (err) {
        // THE TREE IS ALREADY ON DISK, SO THE ERROR SAYS WHICH ONE (queue row 1799). A book that refuses the record threw
        // with `made` in hand and the caller could not find the tree it had to remove: a refusal that says "no tree was
        // cut" beside a tree that stands is the shape this row is about. Recording it on the error is what lets
        // `create`'s failure path and the SPAWN doors roll it back in the same breath.
        if (err && typeof err === "object" && !err.cutTree) {
          err.cutTree = made.path;
          err.cutBranch = branch;
        }
        throw err;
      }
    }
    made.kind = cutKind.kind;
    // `localOnly` on the ANSWER is the tree's state AFTER the answers this cut carried: a row's `landing: true` lifts a
    // local-only kind, so the paragraph the caller renders reads the same answer the record holds.
    made.localOnly = Boolean(cutKind.localOnly && landing !== true);
    made.kindWhy = cutKind.why || "";
    return made;
  }

  // THE FEATURE CONTAINER'S TREE. A turnover branch is a branch until something stands on it, and the model says a
  // turnover branch's tree IS the feature container: research and implementation trees are cut from it, an
  // implementation's work merges back into it, and the chart hangs them under it. This is the one cut that makes it,
  // used by the implementation auto-cut (makeWorktree, POST /api/worktree/child) and by the permission card's answer.
  // It REUSES what an earlier cut made - a worktree already holding the branch is the container, and a local branch
  // with no worktree is put on one - so two cuts for one feature cannot make two containers.
  //
  // `base` is the project's base the container starts from (main, usually) and is recorded as its parent: main is
  // never a chart parent, so the container draws top-level beside the checkout and its children hang under IT.
  async cutTurnoverTreeFor({ repoDir, project = null, branch = "", base = "", mainBranch = null, key = "", cutBy = null } = {}) {
    const repo = cleanPath(repoDir);
    const name = String(branch || "").trim();
    if (!repo) return { ok: false, error: "no project directory to cut the feature's turnover tree in" };
    if (!name) return { ok: false, error: "the feature's turnover branch has no name" };
    // RULE 5: ONE CAMPAIGN, ONE PROJECT. Every container is cut HERE, so the registry-wide check is here too: a key
    // another project already files is refused before a tree or a branch exists, and the sentence names that project.
    // server.js injects `campaignOwnerFor`; a bare Jobs built by a test has none, and the spawner's own check stands.
    const campaign = String(key || "").trim();
    if (campaign && project && typeof this.campaignOwnerFor === "function") {
      const owner = this.campaignOwnerFor(project, campaign);
      if (owner) {
        return {
          ok: false,
          // A POLICY REFUSAL, not a failure to make the tree: the campaign belongs to another project. `refused` is
          // what makeWorktree reads to word it as one (lib/cut-refusal.js).
          refused: true,
          code: "campaign-owned",
          error:
            `the campaign \`${campaign}\` is already filed on project ${owner.project} (${owner.branch}) - one ` +
            `campaign belongs to one project, so no container was cut for ${project}`,
        };
      }
    }
    const where = turnoverTreePath(repo, name);
    if (!where) return { ok: false, error: `the feature's turnover branch ${name} has no directory to stand in` };
    // 0. The project's own checkout standing ON this branch IS the container for this feature: git will not check the
    //    branch out a second time, and a second tree is not what the model asks for. Nothing is cut and no record is
    //    written for the checkout (it is not a tree the panel cut).
    const head = await gitOut(repo, ["symbolic-ref", "--short", "HEAD"]);
    if (head && String(head).trim() === name) {
      return { ok: true, branch: name, path: repo, parent: null, sha: null, reused: true, checkout: true };
    }
    // 1. A worktree already standing on the branch IS the container: return it, never a second one.
    const listed = await gitOut(repo, ["worktree", "list", "--porcelain"]);
    if (listed) {
      let block = null;
      for (const line of String(listed).split(/\r?\n/)) {
        if (line.startsWith("worktree ")) block = { path: cleanPath(line.slice(9)) };
        else if (line.startsWith("branch ") && block) {
          const on = String(line.slice(7)).trim().replace(/^refs\/heads\//, "");
          if (on === name) {
            const sha = await gitOut(repo, ["rev-parse", `refs/heads/${name}`]);
            return { ok: true, branch: name, path: block.path, parent: null, sha: sha ? String(sha).trim().toLowerCase() : null, reused: true };
          }
        } else if (!line.trim()) block = null;
      }
    }
    // 2. The branch exists but no worktree holds it: put a tree on it, cut from nothing.
    // 3. The branch does not exist: cut it from the project's base, locally when it is there and
    //    `origin/<base>` when only the remote carries it. A fixture with neither falls back to the checkout's ref.
    const localRef = await gitOut(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    const exists = Boolean(localRef) && /^[0-9a-f]{40,64}$/i.test(String(localRef).trim());
    const asked = String(base || mainBranch || "main").trim() || "main";
    let start = null;
    let startName = asked;
    if (exists) {
      start = { ref: name, sha: String(localRef).trim().toLowerCase(), how: `the existing turnover branch ${name}` };
      if (name === asked) startName = String(mainBranch || "main").trim() || "main";
    } else {
      for (const candidate of [asked, `origin/${asked}`]) {
        const sha = await gitOut(repo, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
        if (sha && /^[0-9a-f]{40,64}$/i.test(String(sha).trim())) {
          start = { ref: candidate, sha: String(sha).trim().toLowerCase(), how: candidate };
          startName = branchNameOf(candidate) || asked;
          break;
        }
      }
      if (!start) {
        const fallback = await this.startRefOf(repo);
        start = fallback?.ref ? { ref: fallback.ref, sha: fallback.sha, how: fallback.how } : null;
        startName = branchNameOf(start?.ref) || asked;
      }
    }
    if (!start?.ref) return { ok: false, error: `nothing in ${repo} to cut the feature's turnover tree from` };
    if (existsSync(where)) return { ok: false, error: `${where} is already there - pick another feature key, or remove that tree` };
    const args = ["-C", repo, "worktree", "add"];
    if (!exists) args.push("-b", name);
    args.push(where, start.ref);
    const checkoutStarted = Date.now();
    // WHICH CEILING THIS REPO NEEDS (queue row 1786): a partial clone's checkout pays the network per blob, so its
    // container is cut under the fuller share; a full clone keeps the 45,000 ms one. Same probe, same numbers, as
    // makeWorktree and the child cut (lib/cut-ceiling.js).
    const ceiling = await checkoutCeilingForRepo(repo, gitOut);
    try {
      // The same share of the cut's budget as every other cut (lib/cut-ceiling.js), stated in one place.
      await panelChildren.exec("panel", "git", args, { timeout: ceiling.ceilingMs, kind: "git" });
    } catch (e) {
      // A CONTAINER THAT DIED AT THE CEILING IS CLEANED TOO (queue row 1468). A half-cut container is worse than a
      // half-cut child: `cutTurnoverTreeFor` REUSES whatever holds this branch (step 1 above), so a tree left standing
      // here would be handed to the next feature as its container - registered, locked, and carrying a half-written
      // checkout. The cleanup removes the directory and git's record, and deletes the branch only when this cut made
      // it and it still points at the base.
      let cleanup = null;
      if (typeof this.discardHalfCut === "function") {
        try {
          cleanup = await this.discardHalfCut({ repoDir: repo, target: where, branch: name, startSha: start.sha, createdBranch: !exists });
        } catch (err) {
          cleanup = { ok: false, error: String((err && err.message) || err), sentence: "what the failed cut left behind could not be checked" };
        }
      }
      const failed = cutCeilingError(e, { elapsed: Date.now() - checkoutStarted, partialClone: ceiling.partialClone, cleanup });
      // The wording this path has always given for git's own refusal is kept: only a ceiling death is rewritten.
      const refused = failed === e ? `git worktree add refused: ${String((e && e.message) || e)}` : failed.message;
      return { ok: false, error: refused, phase: failed.phase || null, cleanup };
    }
    const madePath = cleanPath(where);
    // The container's OWN record: turnover, the one kind a tree on a turnover branch records. Its parent is the base
    // it was cut from, which the chart reads as top-level (main is never a parent).
    const record = planTurnoverContainer({ project: project || "", key, parent: startName, mainBranch, branch: name });
    if (this.parents && typeof this.parents.record === "function") {
      try {
        this.parents.record({ project, branch: name, path: madePath, startRef: start.ref, startSha: start.sha, parentName: startName, by: `the panel (the feature's turnover tree - ${record.why})` });
      } catch {
        /* the cut happened; a book that cannot be written is a row with no parent, not a failed container */
      }
    }
    try {
      // The container's record carries the SAME shape every cut writes: the kind in force (`turnover`, the one kind a
      // container records), nothing stated by a row, not local only, and who asked for the cut.
      await this.rememberParent(madePath, name, startName, {
        kind: record.kind,
        statedKind: null,
        inferredKind: null,
        localOnly: false,
        by: cutBy || `the panel (the feature's turnover tree - ${record.why})`,
        // THE CONTAINER'S OWN CUT: the one record that may carry `turnover`.
        container: true,
      });
    } catch {
      /* the same */
    }
    return { ok: true, branch: name, path: madePath, parent: startName, sha: start.sha, reused: false, kind: record.kind, why: record.why };
  }

  loadParents() {
    if (!this.parentsPath || !existsSync(this.parentsPath)) return new Map();
    try {
      const raw = JSON.parse(readFileSync(this.parentsPath, "utf8"));
      const out = new Map();
      for (const [key, rec] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
        if (!rec || typeof rec !== "object") continue;
        const parent = String(rec.parent ?? "").trim();
        if (!parent) continue;
        out.set(key, {
          parent,
          branch: rec.branch ? String(rec.branch) : null,
          tree: rec.tree ? String(rec.tree) : null,
          // The KIND the cut decided, which half of it the row stated, and whether the reader has lifted a local-only
          // one. All optional: a record written before the rule existed (or by a pinned cut, which has no kind) simply
          // has none, and that absence is the honest answer.
          kind: rec.kind ? String(rec.kind) : null,
          // null means the cut recorded that nothing was stated - distinct from absent, which is a record written
          // before the field existed. The two are both "no stated word", but only one of them was ever a choice.
          statedKind: rec.kind ? (rec.statedKind ? String(rec.statedKind) : null) : null,
          inferredKind: rec.inferredKind ? String(rec.inferredKind) : null,
          localOnly: typeof rec.localOnly === "boolean" ? rec.localOnly : null,
          by: rec.by ? String(rec.by) : null,
          // Why a record has NO kind, when a step wrote one deliberately without it (lib/branch-kind-backfill.js).
          // Absent on a record a cut wrote, which always decided a kind or said nothing at all.
          kindReason: !rec.kind && rec.kindReason ? String(rec.kindReason) : null,
          lifted: rec.lifted === true,
          // …and the row a SPAWN carried when it pre-lifted this record: absent on a person's lift, so the reader of
          // this book can say which of the two wrote `lifted`.
          preLiftedBy: rec.preLiftedBy ? String(rec.preLiftedBy) : null,
          at: rec.at || null,
        });
      }
      return out;
    } catch {
      return new Map(); // an unreadable record is not a reason to refuse to cut a tree
    }
  }

  saveParents() {
    if (!this.parentsPath) return null;
    try {
      mkdirSync(path.dirname(this.parentsPath), { recursive: true });
      // Newest first and capped: this is a lookup table for live trees, not a history.
      const entries = [...this.treeParents.entries()].sort((a, b) => String(b[1].at || "").localeCompare(String(a[1].at || ""))).slice(0, 500);
      // The write is returned so a caller at the CUT can await it: the kind is part of the record this file IS, and a
      // cut that answers before the record lands is a tree a route could decide a push for with nothing written yet.
      return writeFileQueued(this.parentsPath, `${JSON.stringify(Object.fromEntries(entries), null, 0)}\n`);
    } catch {
      /* a record we cannot write costs one paragraph, never the run */
      return null;
    }
  }

  // ---- the cut book forgets what is dead (queue row 1161) ---------------------------------------------------------
  // `saveParents` calls this file "a lookup table for live trees, not a history" and spends its 500-entry cap on the
  // newest records - but nothing ever REMOVED one, so dead records sat in the cap and evicted live ones. Measured
  // 2026-12-17 for agent-worktree-gui: 182 turnover records, 138 with neither a tree on disk nor a branch in git,
  // 6 with only the branch (5 of them merged), 37 with a tree (28 merged).
  //
  // The two death tests and the parent closure live in lib/parent-book-prune.js, one rule for both books; this method
  // is the cut book's half - what belongs to the project, the live runs, and the write. It never reads git or gh
  // itself: the CALLER hands in the facts it read (the panel's own slow pass, `warmParents` in server.js), so a git
  // read that failed can be passed as null and prunes nothing rather than reading as "a fleet with no trees".
  //
  // A record's tree is put in scope by the checkout it sits under (`<project>/...`), and a record that names no tree
  // of its own is in scope when its branch carries the tag of one that does - the other key form of the same tree.
  // Every record this book holds carries a tree today; the rule is written for the shape the file allows rather than
  // the shape it happens to have, because `treeParentKey` is what decides the key and it has changed once already.
  async pruneParents({ project = null, projectDir = null, worktrees = null, branches = null, merged = null, live = null, save = true } = {}) {
    const root = normTree(projectDir);
    const scoped = [];
    const tags = new Set();
    for (const [key, rec] of this.treeParents) {
      if (!rec) continue;
      const tree = normTree(rec.tree);
      if (!root || !tree || !(tree === root || tree.startsWith(`${root}/`))) continue;
      scoped.push({ key, branch: rec.branch || null, tree: rec.tree || null, parent: rec.parent || null });
      const tag = tagOf(rec.branch || "") || tagOf(rec.tree || "");
      if (tag) tags.add(String(tag).toLowerCase());
    }
    const have = new Set(scoped.map((rec) => rec.key));
    for (const [key, rec] of this.treeParents) {
      if (!rec || have.has(key) || rec.tree) continue;
      const tag = tagOf(rec.branch || "");
      if (!tag || !tags.has(String(tag).toLowerCase())) continue;
      scoped.push({ key, branch: rec.branch || null, tree: null, parent: rec.parent || null });
    }
    if (!scoped.length || !root) return { drop: [], keep: [], refused: "", why: "this project holds no record in the cut book" };
    const held = live instanceof Set || Array.isArray(live)
      ? live
      : (this.list() || []).filter((j) => j && isLiveJobStatus(j.status) && jobTreePath(j)).map((j) => jobTreePath(j));
    const out = deadBookRecords({ records: scoped, worktrees, branches, merged: Array.isArray(merged) ? merged : [], live: held });
    for (const row of out.drop) this.treeParents.delete(row.key);
    if (out.drop.length && save) await this.saveParents();
    return out;
  }

  // The record of what a tree was cut from, written at the cut - ONE writer for every cut path (the assistant's SPAWN
  // through `makeWorktree`, the reader's ＋ through server.js, the feature container through `cutTurnoverTreeFor`).
  // Two writers of one book is how the panel and the checkout come to disagree.
  //
  //   kind          the kind IN FORCE: what the panel draws and what lib/push-permissions.js gates a push on
  //   statedKind    the word the ROW (or the reader) itself said, or null when nothing was stated - null here is a
  //                 FACT, not a gap: nothing was claimed, so a later reader cannot mistake a default for an answer
  //   inferredKind  the cut's own derivation (lib/branch-kind.js `planCut`), present only when nothing was stated
  //   localOnly     whether that kind is local only (the one list, lib/push-permissions.js)
  //   by            who asked for the cut: the assistant's SPAWN, the reader's ＋, the panel's container cut
  //   kindReason    why a record has NO kind, when a step wrote one deliberately without it (the backfill,
  //                 lib/branch-kind-backfill.js): a null kind with nothing beside it reads as a gap, and this says
  //                 which evidence was looked for and did not answer. Never written beside a kind.
  //
  // `lifted` is the reader's own answer for a local-only tree (see `liftKind`), and `preLiftedBy` is the QUEUE ROW a
  // SPAWN carried when the cut pre-lifted it, so a later reader can tell a panel pre-lift from a person's lift:
  // /api/worktree/kind-lift writes `lifted` and no `preLiftedBy`, so its absence on a lifted record is the person.
  // A CHILD CUT RECORDS ONLY RESEARCH OR IMPLEMENTATION. `container` says this call is the feature container's OWN cut,
  // the one place `turnover` is a kind a record may carry; every other call is a cut that makes a child, and a child is
  // never the container. The guard is here, in the writer, because the six `wtgui/` branches in one board's book were
  // stamped `turnover` by a cut whose parent was a turnover branch - a child made to look like the feature container it
  // was cut from. A caller that passes `turnover` for a child gets the stated or inferred child kind when one is
  // present; with neither, the record stores NO kind and a `kindReason` that says why, rather than a false T.
  rememberParent(tree, branch, parent, { kind = null, statedKind = null, inferredKind = null, localOnly = null, by = null, lifted = false, preLiftedBy = null, kindReason = null, container = false } = {}) {
    const key = treeParentKey(tree, branch);
    if (!key || !parent) return;
    const rec = { parent, branch: branch || null, tree: tree || null, at: new Date().toISOString() };
    const stated = String(statedKind ?? "").trim() || null;
    const inferred = String(inferredKind ?? "").trim() || null;
    const wanted = String(kind ?? "").trim().toLowerCase();
    const allowed = container === true ? BRANCH_KINDS : CHILD_KINDS;
    const inForce = allowed.includes(wanted) ? wanted : allowed.includes(stated) ? stated : allowed.includes(inferred) ? inferred : "";
    if (inForce) {
      rec.kind = inForce;
      rec.statedKind = inForce === stated ? stated : null;
      if (inferred && inForce === inferred) rec.inferredKind = inferred;
      rec.localOnly = typeof localOnly === "boolean" ? localOnly : LOCAL_ONLY_TREE_KINDS.includes(inForce);
    }
    if (by) rec.by = String(by).trim();
    // The reason a record has none: only a record with NO kind carries one, so a later read cannot show a kind and an
    // excuse side by side.
    const refused = wanted && !allowed.includes(wanted) ? wanted : "";
    const why = refused
      ? `${refused} is not a kind this cut records - a cut stores only research or implementation; turnover is the feature container's own cut`
      : String(kindReason ?? "").trim();
    if (!inForce && why) rec.kindReason = why;
    if (lifted) rec.lifted = true;
    // Why it is lifted, when it was not a person: only a lifted record carries a reason, and the reason names the row.
    if (lifted && String(preLiftedBy ?? "").trim()) rec.preLiftedBy = String(preLiftedBy).trim();
    this.treeParents.set(key, rec);
    return this.saveParents();
  }

  // The tree's own record, found the way `parentBranchFor` finds it: by the TAG the key carries, so a branch renamed
  // after the cut still answers for this tree. null means no record - which is not "allowed", it is "nothing was
  // written here", and the push rule only refuses a tree that a record SAYS is local only.
  treeKindFor({ tree = null, branch = null } = {}) {
    const where = String(tree ?? "").trim();
    if (!where) return null;
    const name = String(branch ?? "").trim();
    // The row's own half of the comparison is the same for every record, so it is read once. A row's kind is
    // stamped on every snapshot (server.js `withTreeKinds`), which is one call per row against a book capped at 500
    // entries - and the book's own half now comes from `kindForms`, computed once per record instead of once per
    // record per row.
    const normWhere = normKindPath(where);
    const treeTag = tagOf(where) ? String(tagOf(where)).toLowerCase() : "";
    const nameTag = name && tagOf(name) ? String(tagOf(name)).toLowerCase() : "";
    for (const [key, rec] of this.treeParents) {
      if (!rec) continue;
      const forms = kindFormsOf(rec);
      const tagged = key.startsWith("tag:") ? key.slice(4) : "";
      const samePath = Boolean(forms.tree) && forms.tree === normWhere;
      const sameTag = Boolean(tagged) && Boolean(treeTag) && tagged.toLowerCase() === treeTag;
      const sameBranch = Boolean(name) && Boolean(forms.branch) && (forms.branch === name || (Boolean(forms.branchTag) && forms.branchTag === nameTag));
      if (!samePath && !sameTag && !sameBranch) continue;
      return { ...rec, key };
    }
    return null;
  }

  // The reader LIFTS a local-only kind: the record keeps its kind and gains `lifted: true`. This is the answer that
  // lets a research tree push, and it is written down rather than held in memory - a lift that a restart forgets is a
  // tree that argues with its reader every morning.
  //
  // A LIFT ON A PRE-LIFTED RECORD IS THE READER'S ANSWER, and `preLiftedBy` goes with it: that field is the ONLY thing
  // separating the panel's pre-lift from a person's grant (lib/push-permissions.js `readerLifted`), so a lift that
  // left it behind would leave the push gate refusing the tree the reader just lifted. No new key is written - a
  // pre-lifted record already carries `lifted: true`, and this only removes the field that made it the panel's.
  async liftKind({ tree = null, branch = null } = {}) {
    const rec = this.treeKindFor({ tree, branch });
    if (!rec) return null;
    const next = { ...rec, lifted: true, at: rec.at || new Date().toISOString() };
    delete next.key;
    delete next.preLiftedBy;
    this.treeParents.set(rec.key, next);
    await this.saveParents();
    return next;
  }

  // The parent of a tree, from the best answer available and in that order: what the caller knows, what the panel
  // recorded when it cut the tree, then git's own upstream of the tree's branch. null means "nobody can name it",
  // which is a real answer — lib/branch-policy.js then renders no parent paragraph at all rather than guessing main.
  async parentBranchFor({ tree, branch = null, known = null } = {}) {
    const explicit = branchNameOf(known);
    if (explicit) return explicit;
    const name = String(branch ?? "").trim() || (await gitOut(tree, ["rev-parse", "--abbrev-ref", "HEAD"]));
    if (!name || name === "HEAD") return null;
    const rec = this.treeParents.get(treeParentKey(tree, name));
    // The record is filed under the tree's TAG, and the panel renames a tree's branch after its first turn
    // (lib/tree-names.js changes the slug and keeps the tag) — so a record that names the OLD branch is still this
    // tree's when both names carry the same tag. Only a record with no tag to compare has to match the name exactly:
    // a different branch checked out in the same directory is not the tree the record was written for.
    const sameTree = rec && (!rec.branch || rec.branch === name || (tagOf(name) && tagOf(rec.branch) === tagOf(name)));
    const recorded = sameTree ? branchNameOf(rec.parent) : null;
    if (recorded) return recorded;
    // git's own claim: the branch this one tracks. Only a LOCAL branch is a parent — `refs/remotes/...` names a
    // branch on the shared remote, and a tree tracking main has main as its parent anyway.
    const upstream = await gitOut(tree, ["rev-parse", "--abbrev-ref", `${name}@{upstream}`]);
    if (!upstream) return null;
    const bare = upstream.replace(/^[^/]+\//, "");
    if (!bare || bare === name || bare === "HEAD") return null;
    const exists = await gitOut(tree, ["rev-parse", "--verify", "--quiet", `refs/heads/${bare}`]);
    return exists ? bare : null;
  }

  // ---- what a finished turn left behind -------------------------------------------------
  // The commit a turn starts from. "Did this run leave anything behind" is only answerable against a starting
  // point, and one read of the run's own directory covers both shapes: a new tree branched from the project's
  // head the moment it was cut, an existing one is wherever it stood. Taken before the run is posted.
  async headSha(dir) {
    if (!dir) return null;
    try {
      const { stdout } = await panelChildren.exec("panel", "git", ["-C", dir, "rev-parse", "HEAD"], { timeout: 20_000, kind: "git" });
      return String(stdout || "").trim() || null;
    } catch {
      return null; // not a checkout, or an unborn HEAD: then there is nothing to count against
    }
  }

  // ---- is this tree FIT to take a new worker? ------------------------------------------------------------
  // The two facts `lib/spawn-check.js treeFitnessRefusal` decides on, measured here because this is the module with
  // git. `behind` counts the commits the project's main has that the tree's HEAD does not - the tree's OWN commits
  // do not subtract from it, so a tree with five commits of its own on a base main left a thousand commits ago
  // still reads a thousand behind. `null` means "could not measure" and is NOT a refusal: a git answer that is
  // missing must not become a rule nobody cornered.
  //
  // The base ref prefers `origin/<main>` because that is what the board fetches against; a project with no such
  // remote-tracking ref falls back to the local branch, which is what every cut reads before a round has a parent.
  async mainRefOf(dir, mainBranch = "main") {
    const branch = String(mainBranch || "main").trim() || "main";
    // ONE CHILD FOR BOTH CANDIDATES (queue row 1642). The rule is unchanged - `origin/<branch>` first, the local
    // branch second - but the two candidates used to cost two `rev-parse --verify` children, and a start's cost is
    // its children (measured: 14 git children per attachment spawn, 115 to 220 ms each on this host).
    // `for-each-ref` prints only the refs that EXIST and exits 0 either way, so a checkout with neither answers
    // nothing, exactly as the pair did. The refname is compared, never matched by prefix, so a `mainline` branch
    // cannot answer for `main`; the pattern's own prefix rule already stops at a slash, and the map makes the
    // comparison exact.
    const out = await gitOut(dir, ["for-each-ref", "--format=%(refname) %(objectname)", `refs/remotes/origin/${branch}`, `refs/heads/${branch}`]);
    const found = new Map();
    for (const line of String(out || "").split(String.fromCharCode(10))) {
      const [ref, sha] = line.trim().split(/\s+/);
      if (ref && sha && /^[0-9a-f]{40,64}$/i.test(sha)) found.set(ref, sha.toLowerCase());
    }
    for (const [ref, name] of [[`refs/remotes/origin/${branch}`, `origin/${branch}`], [`refs/heads/${branch}`, branch]]) {
      if (found.has(ref)) return { ref: name, sha: found.get(ref) };
    }
    return null;
  }

  // Whether `sha` is already on `ref` - the one git fact that says a turnover branch has LANDED. Exit 1 means "not an
  // ancestor", which is an answer, so this catches and returns false rather than throwing.
  async isAncestorOf(dir, sha, ref) {
    const at = String(sha || "").trim();
    const on = String(ref || "").trim();
    if (!at || !on) return false;
    try {
      await panelChildren.exec("panel", "git", ["-C", dir, "merge-base", "--is-ancestor", at, on], { timeout: 15_000, kind: "git" });
      return true;
    } catch {
      return false;
    }
  }

  // The measurement behind the fitness answer: uncommitted files (the count AND their paths, so a warning can name
  // them - queue row 989), how far behind the project's main the tree's HEAD is, how many commits the tree carries
  // that main does not have, the branch it is on, and which ref that was measured against. Never throws - a tree git
  // cannot read answers `{ read: false, dirty: 0, files: [], behind: null, ahead: null }`, and a caller's sentence
  // then rests on nothing it did not measure. `read` is what separates "git answered zero" from "git could not
  // answer", so no caller can report a dirty tree as clean on a failed read.
  //
  // `ahead` is not a refusal input (a tree with unlanded commits is allowed, and the reuse rule may pick it on
  // purpose); it is the number a caller QUOTES so the reader can see what a worker would be standing in.
  async treeFitness(dir, { mainBranch = "main" } = {}) {
    if (!dir) return { read: false, dirty: 0, files: [], behind: null, ahead: null, branch: null, mainRef: null, headSha: null };
    // THE STATUS IS READ RAW, not through `gitOut`: its `.trim()` eats the leading space of a ` M path` line, and the
    // first entry of every dirty tree is exactly that shape - the path would lose its first character (measured:
    // `docs/...` came back as `ocs/...`).
    let status = null;
    try {
      const { stdout } = await panelChildren.exec("panel", "git", ["-C", dir, "status", "--porcelain"], { timeout: 20_000, kind: "git", maxBuffer: 4 * 1024 * 1024 });
      status = String(stdout || "");
    } catch {
      status = null; // git cannot read this directory: `read: false`, and no caller may call it clean
    }
    const read = status !== null;
    // Porcelain is `XY <path>` (a rename is `XY <old> -> <new>`); the PATH is what a warning names, so the two
    // status columns and the rename arrow are stripped rather than counted. Quoted paths (git escapes spaces and
    // non-ASCII in them) are unquoted so the sentence reads the path a reader can find.
    const files = String(status || "")
      .split(String.fromCharCode(10))
      .map((line) => line.replace(/\s+$/, ""))
      .filter((line) => line.trim())
      .map((line) => {
        const rest = line.length > 3 ? line.slice(3) : "";
        const arrow = rest.lastIndexOf(" -> ");
        const raw = arrow >= 0 ? rest.slice(arrow + 4) : rest;
        const path = raw.trim();
        return path.startsWith('"') && path.endsWith('"') && path.length >= 2 ? path.slice(1, -1).replace(/\\"/g, '"') : path;
      })
      .filter(Boolean);
    const dirty = files.length;
    // ONE CHILD FOR THE BRANCH AND THE COMMIT (queue row 1642). `rev-parse` prints one line per rev in the order it
    // was asked, so `HEAD --abbrev-ref HEAD` answers the tip and the branch in ONE process - they were two children
    // of one start, and a start is a budget of children. The branch answer is handed on rather than re-read: the
    // landing paragraph's `parentBranchFor` asked `rev-parse --abbrev-ref HEAD` again a moment later, the third child
    // of the start to read the same object. An unborn HEAD is unchanged in behaviour: `rev-parse` exits 128 there and
    // `gitOut` answers null, which is what the separate reads answered too (measured on this host, `--abbrev-ref` on
    // an unborn HEAD prints `HEAD` and exits 128 - a read that failed, not a branch called HEAD).
    const headOut = await gitOut(dir, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]);
    const headLines = String(headOut || "")
      .split(String.fromCharCode(10))
      .map((line) => line.trim())
      .filter(Boolean);
    const headSha = headLines.find((line) => /^[0-9a-f]{40,64}$/i.test(line)) || null;
    const branch = headLines.find((line) => !/^[0-9a-f]{40,64}$/i.test(line)) || null;
    const base = await this.mainRefOf(dir, mainBranch);
    let behind = null;
    let ahead = null;
    if (base) {
      // ONE CHILD FOR BOTH COUNTS. `--left-right --count HEAD...base` prints the LEFT count (commits HEAD has that
      // the base does not - `ahead`) then the RIGHT count (commits the base has that HEAD does not - `behind`), which
      // ARE the two `rev-list --count` reads this replaces, in that order. A count that could not be read stays null,
      // the same could-not-measure the two calls answered on their own.
      const counts = String((await gitOut(dir, ["rev-list", "--left-right", "--count", `HEAD...${base.ref}`])) || "").trim();
      const parts = counts ? counts.split(/\s+/) : [];
      const own = parts.length === 2 ? Number(parts[0]) : NaN;
      const missing = parts.length === 2 ? Number(parts[1]) : NaN;
      if (Number.isFinite(own) && own >= 0) ahead = own;
      if (Number.isFinite(missing) && missing >= 0) behind = missing;
    }
    return { read, dirty, files, behind, ahead, branch, mainRef: base?.ref || null, mainSha: base?.sha || null, headSha };
  }

  // What the panel did to this run, when the panel is what ended it. First record wins: the wall-clock cap
  // that asked for the stop is the reason, not the stop request that followed it.
  terminate(j, by, extra = {}) {
    if (!j) return null;
    if (!j.termination) j.termination = { by, at: new Date().toISOString(), ...extra };
    return j.termination;
  }

  // The facts of a finished turn, in one place: the exit status (read from the run's terminal result plus
  // whatever this panel did to it), how long it took, and the notice payload built from those and the tree.
  // Every path that ends a turn calls this — the run's terminal event, the polled status, a reconciled
  // restart, and the failures that never reached the gateway.
  //
  // A live turn has no completion, however quiet: there is nothing to announce until the run says it ended.

  // WHAT REFUSED THIS RUN, recorded once, before the outcome and the completion notice are built from `error`
  // (queue row 1295). Three things are written, and every surface reads them from here:
  //   * `refusal` on the record: {by, kind, status, message, sentence, at}, on the summary as `refusal`;
  //   * the refusal SENTENCE on `error`, which the card's foot prints, the completion notice takes as its reason and
  //     the queue row's requeue reads through `lastLine`;
  //   * one console line, so the card is drawn with it and not only described by a field.
  // A `no-tree` refusal keeps the error it already has: that sentence names the gateway restart the panel measured,
  // and the refusal is the READING of it, not a replacement for it.
  noteRunRefusal(j) {
    if (!j) return null;
    if (j.refusal) return j.refusal;
    if (isLiveJobStatus(j.status)) return null;
    const found = runRefusalOf(j);
    if (!found) return null;
    j.refusal = { ...found, at: new Date().toISOString() };
    if (found.kind !== "no-tree") j.error = found.sentence;
    // One console line, unless one already carries this sentence. The provider's WORDS alone are not enough to skip
    // it: a start refusal's record already holds "gateway refused the run (HTTP 402): <words>" (lib/jobs/post-run.js),
    // and that line does not say what refused it in the terms the reader acts on.
    const marker = found.sentence.slice(0, 90);
    const already = (j.lines || []).slice(-4).some((line) => String(line?.text || "").includes(marker));
    if (!already) this.push(j, { kind: "raw", text: found.sentence });
    this.onLog(`run ${j.id}: ${found.sentence}`);
    return j.refusal;
  }

  finalise(j, { runStatus = null, run = null } = {}) {
    if (!j) return null;
    if (isLiveJobStatus(j.status)) return null;
    // WHAT REFUSED IT comes first: the outcome and the completion notice below are built from `error`, and a refusal
    // read after them would leave the card saying "the run ended failed with no final message" beside a job record
    // that knows the provider's own words.
    this.noteRunRefusal(j);
    // A steer refusal belonged to the step that was running then: the turn is over, so the verdict goes with it (the
    // predicate's status gate answers for the card from here).
    j.steerRefused = null;
    // `done`/`cancelled` are the card's words; the run's own are `completed`/`cancelled`.
    const status = runStatus || (j.status === "done" ? "completed" : j.status);
    // Read the exit status only when there is something to read it from, or when nothing has yet: the tree
    // measurement lands after the turn settles and calls this again, and re-deriving the outcome from the
    // card's status word there would throw away what the run's own result said (measured: a run whose result
    // carried `exit_code: 3` came back "not published" a second later, because the status word was all the
    // second reading had).
    if (!j.outcome || run || runStatus) {
      // A REFUSAL IS THE REASON THE NOTICE CARRIES (queue row 1295): the terminal event's own error is the provider's
      // wrapper, and the assistant that reads the notice needs the sentence that says who refused the run and what
      // they said. `no-tree` keeps the error it measured, because the refusal there is the reading, not the reason.
      const refusalText = j.refusal && j.refusal.kind !== "no-tree" ? j.refusal.sentence : null;
      const forOutcome = refusalText ? { ...(run || {}), error: refusalText } : run || (j.error ? { error: j.error } : {});
      // THE TOOL-CALL CAP, READ ONCE AT THE SETTLE (queue row 1625). `capHit` is taken from the run's own counter, so
      // the word `capped` and the count on the row cannot come from two different readings. The record rides on the job
      // so the queue, the brief and a script read the same number, and it is null on every run that ended below it.
      const cap = capHit(j);
      j.cap = cap;
      j.outcome = outcomeFrom({ runStatus: status, run: forOutcome, termination: j.termination || null, cap });
    }
    j.exitCode = j.outcome.exitCode;
    const started = Date.parse(j.startedAt || "");
    const ended = Date.parse(j.endedAt || "");
    if (Number.isFinite(started) && Number.isFinite(ended)) j.durationMs = Math.max(0, ended - started);
    // WHAT THE RUN'S TREE CAN SAY ABOUT ITS INITIATIVE ATTACHMENT (queue row 1453). Measured here, at the settle,
    // because a worker's attach is an HTTP call the panel itself answers: the turn's own stream never carries it, so
    // an add that came back 202 - or one posted to a panel that then died - left the payload silent. The reader is
    // the panel's (server.js), and a panel without an initiative store leaves the field absent rather than claiming
    // the run attempted nothing.
    const initiative = this.initiativeFactOf(j);
    j.completion = completionPayload({ ...j, report: readReport(j), ...(initiative ? { initiative } : {}) });
    // THE POINT OF NO RETURN FOR AN EPHEMERAL RUN: the outcome and the exit code are on the record, so the session
    // can go with the turn (queue row 783). Fired and forgotten on purpose - the settle never waits on a gateway, and
    // a refused delete is a log line and a chip, never a finished run turned into a failed one.
    this.retireEphemeralSession(j);
    return j.completion;
  }

  // The settle's reader of the initiative map (queue row 1453), set by the panel after its stores exist (server.js
  // `jobs.initiativeFactFor`). Optional on purpose: a bare Jobs - a test, a tool, a panel with no initiative file -
  // has no map to read, and then the completion carries no attach fact at all rather than one it did not measure.
  // A reader that throws is a journal line, never a lost settle: the run's outcome matters more than its filing.
  initiativeFactOf(j) {
    if (typeof this.initiativeFactFor !== "function") return null;
    try {
      return this.initiativeFactFor(j) || null;
    } catch (e) {
      this.onLog(`run ${j?.id}: the initiative map could not be read at the settle (${String((e && e.message) || e)}) - the completion carries no attach fact`);
      return null;
    }
  }

  // A RUN MARKED EPHEMERAL LEAVES NO SESSION BEHIND (queue row 783). A short landing run is a branch, a pull request
  // and a card; its transcript is a conversation nobody is meant to read again, and sweeping those off the gateway by
  // hand was a manager's job. So when such a run settles - here, on the path that already records the outcome and the
  // exit code - the panel asks the gateway to delete the session with its OWN key (`DELETE /api/sessions/<id>`) and
  // writes the act down on the panel log and on the card.
  //
  // Four rules, each one line below:
  //   * no flag, no delete: the marker is on the record, read at the cut from the SPAWN line's EPHEMERAL word;
  //   * a LIVE run's session is never touched: this card must be settled, and no OTHER live run may hold the same
  //     session (a reply that started before this card ended would lose its transcript mid-turn);
  //   * the panel's own assistant sessions are never touched - that is the board's own memory, whatever a marker said;
  //   * a failed delete is logged and changes nothing about the settle.
  //
  // `ephemeralRetired` is written BEFORE the request, so a second `finalise` (the tree measurement re-reads the
  // outcome) cannot send a second DELETE, and it is the durable record of what the gateway answered. The promise is
  // returned for tests and callers that want to watch the act; `finalise` never awaits it.
  retireEphemeralSession(j) {
    if (!j || j.ephemeral !== true || j.ephemeralRetired) return null;
    const sessionId = String(j.sessionId || "").trim();
    if (!sessionId) return null;
    if (isLiveJobStatus(j.status)) return null;
    const at = new Date().toISOString();
    // The assistant's own thread is a Hermes session too, and it is the panel's memory rather than a worker's
    // conversation. `assistant: true` is the flag lib/jobs/job-record.js writes for those turns; lib/assistants.js
    // `threadFor` names their sessions `panel-assistant`, `panel-assistant-2`, ... - checked as well, because a job
    // loaded from an older store can carry the thread without the flag.
    const own = j.assistant === true || String(j.thread || "").startsWith("panel-assistant") || sessionId.startsWith("panel-assistant");
    if (own) {
      j.ephemeralRetired = { at, sessionId, status: "skipped", code: "panel_assistant_session" };
      this.onLog(`run ${j.id} settled: session ${sessionId} is the panel's own assistant session - never deleted`);
      return null;
    }
    const sharing = [...this.jobs.values()].filter(
      (x) => x && x.id !== j.id && isLiveJobStatus(x.status) && String(x.sessionId || "").trim() === sessionId,
    );
    if (sharing.length) {
      j.ephemeralRetired = { at, sessionId, status: "skipped", code: "run_live" };
      this.onLog(`run ${j.id} settled: session ${sessionId} still holds a live run (${sharing.map((x) => x.id).join(", ")}) - not deleted`);
      return null;
    }
    j.ephemeralRetired = { at, sessionId, status: "asked" };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), EPHEMERAL_DELETE_MS);
    const door = this.doorFor(j);
    const url = `${String(door.url || "").replace(/\/+$/, "")}/api/sessions/${encodeURIComponent(sessionId)}`;
    return fetch(url, { method: "DELETE", headers: this.headersFor(j), signal: ctrl.signal })
      .then(async (res) => {
        let code = "";
        try {
          const body = await res.json();
          code = String(body?.error?.code || body?.code || "");
        } catch {
          /* a body that is not JSON says nothing the status has not already said */
        }
        // 404 with the gateway's own `session_not_found` is the gateway saying it is already gone: the act this exists
        // for has happened, by someone else. Any other 404 (a route this build does not serve) is a refusal, because
        // a session that was never deleted must not be reported as gone.
        const alreadyGone = res.status === 404 && code === "session_not_found";
        const answer = alreadyGone ? "gone" : res.ok ? "deleted" : "refused";
        j.ephemeralRetired =
          answer === "refused"
            ? { at, sessionId, status: answer, http: res.status, ...(code ? { code } : {}) }
            : { at, sessionId, status: answer, ...(code ? { code } : {}) };
        if (answer === "refused") {
          const why = `http ${res.status}${code ? ` ${code}` : ""}`;
          this.onLog(`run ${j.id} settled: ephemeral session ${sessionId} was NOT deleted (${why}) - the run is settled anyway`);
          this.push(j, { kind: "dim", text: `ephemeral run: the gateway refused the session delete (${why}) - the card is settled, the session remains` });
        } else {
          const said = answer === "deleted" ? "deleted at the gateway" : "was already gone at the gateway";
          this.onLog(`run ${j.id} settled: ephemeral session ${sessionId} ${said}`);
          this.push(j, { kind: "dim", text: `ephemeral run: session ${sessionId} ${said}` });
        }
        this.schedulePersist?.();
        return j.ephemeralRetired;
      })
      .catch((e) => {
        // A delete that never reached the gateway is the same answer as a refusal for the settle: nothing failed.
        const reason = String((e && e.message) || e).slice(0, 160);
        j.ephemeralRetired = { at, sessionId, status: "failed", code: reason };
        this.onLog(`run ${j.id} settled: the session delete for ${sessionId} failed (${reason}) - the run is settled anyway`);
        this.push(j, { kind: "dim", text: `ephemeral run: the session delete failed (${reason}) - the card is settled, the session remains` });
        this.schedulePersist?.();
        return j.ephemeralRetired;
      })
      .finally(() => clearTimeout(timer));
  }

  // One run's release request, read ONCE and only recorded. Split out of `measureTree` for two reasons: the seam is
  // testable without a panel (`finalMessage` in, a request on the tree out), and a second `measureTree` — the re-read
  // after a rename, the reconcile a restart runs — must not record the same marker twice.
  //
  // It deliberately cannot reach the executor: `releases.record` writes a request down and returns. The sweep in
  // server.js acts on it after this turn has settled, which is the whole point of the grammar — a worker asks, and
  // the panel (a process whose cwd is outside every tree) decides.
  harvestRelease(j) {
    if (!this.releases || !j || j.releaseHarvested) return null;
    j.releaseHarvested = true;
    const asked = this.releases.record({ job: j, finalText: String(j.finalMessage || "") });
    for (const line of asked.lines) this.push(j, line);
    j.releaseAsked = asked.requests.map((r) => ({ path: r.path, requestedAt: r.requestedAt, runId: r.runId }));
    return asked;
  }

  // One run's handed-back deliverables, read ONCE and only recorded. Beside `harvestRelease` and on the same rule:
  // a second `measureTree` over the same message must not record the same marker twice.
  //
  // The mark is set AFTER the store accepted the lines and ONLY when the message carried a marker:
  //   * a failed write leaves it unset, so the next pass retries (the rows it accepted are in the store's memory);
  //   * a message with NO marker leaves it unset too, because a live job restored at boot is measured once with no
  //     final message, and again when the gateway confirms it completed — marking the empty pass would swallow that
  //     job's real delivery.
  //
  // `record()` is written not to throw; the try/catch is the belt to that brace, because `measureTree` has no
  // try/catch of its own and an exception here is an unhandled rejection in the settle path.
  harvestDeliverables(j, tree = null) {
    if (!this.deliverables || !j || j.deliverHarvested) return null;
    // Who the row names: the label the reader gave the thread, then Hermes' own title, then the thread itself. Read
    // defensively, because a Jobs built as a test harness (a bare prototype with only a store and `push`) has no
    // label map — and a name that cannot be read must not refuse a delivery.
    let agent = j.thread || null;
    try {
      agent = this.labelFor?.(j.thread) || this.sessionInfoFor?.(j.thread)?.title || j.thread || null;
    } catch {
      /* an unreadable name leaves the thread's own */
    }
    let out;
    try {
      out = this.deliverables.record({
        job: j,
        tree, // {path, branch} as locate() measured it, in THIS pass
        finalText: String(j.finalMessage || ""),
        agent,
      });
    } catch (e) {
      this.push(j, { kind: "raw", text: `⚠ DELIVER was NOT read — ${String((e && e.message) || e)}` });
      return null;
    }
    for (const line of out.lines) this.push(j, line);
    if (out.saved === false) {
      this.push(j, { kind: "raw", text: `⚠ DELIVER was NOT recorded — ${out.error || "the list could not be written"}` });
      return out; // the mark stays unset: the next pass retries
    }
    if (out.parsed > 0) j.deliverHarvested = true;
    // Diagnostics only, and NOT in the persist map: the store is the record.
    j.delivered = { added: out.added, updated: out.updated, refused: out.refused };
    return out;
  }

  // One run's delivery for the REVIEW LANE, read ONCE at the same seam as the TODO, RELEASE and DELIVER harvests.
  //
  // The delivery is INFERRED from what the panel already holds - the run's final message and the row's close reason
  // (lib/review-inbox.js `parseDelivery`) - because that is the whole point of the lane: a finished result that a
  // reader has to remember is a result nobody checks. No new agent verb, and no optional field on a close action,
  // is asked of any worker.
  //
  // The mark is set after the store answered, on the same rule as `harvestDeliverables`: a run whose message held
  // nothing to check leaves it UNSET, so a live job measured once at boot with no final word can still record its
  // real delivery when the gateway confirms it completed. A tree this pass could not locate is not a row, and a
  // delivery keyed to a path nobody can see would be a marker nothing draws.
  harvestReview(j, tree = null) {
    if (!this.reviewInbox || !j || j.reviewHarvested) return null;
    const treePath = tree?.path || jobTreePath(j) || j.worktreePath || null;
    if (!treePath) return null;
    let out;
    try {
      out = this.reviewInbox.record({
        project: j.project || j.projectName || null,
        path: treePath,
        runId: j.id || null,
        thread: j.thread || null,
        text: String(j.finalMessage || ""),
        reason: closeReason(j),
        at: j.endedAt || null,
      });
    } catch (e) {
      this.push(j, { kind: "raw", text: `⚠ the delivery was NOT read — ${String((e && e.message) || e)}` });
      return null;
    }
    j.reviewHarvested = true;
    if (out.skipped) return out;
    if (out.saved === false) {
      this.push(j, { kind: "raw", text: `⚠ the delivery was NOT recorded — ${out.error || "the review store could not be written"}` });
      return out;
    }
    // The panel's own line, and the only thing the run's transcript gains: the card itself is drawn from the store
    // by the row. It says what was recorded so a reader who never opens the row still sees the lane pick it up.
    if (out.line) this.push(j, { kind: "dim", text: out.line });
    // Diagnostics only, not in the persist map: the store is the record.
    j.delivery = { summary: out.entry?.summary || "", report: out.entry?.report || null, next: (out.entry?.next || []).length };
    return out;
  }

  // THE TREES A LIVE RUN IS STANDING IN, for the collision book's absence question. Read from the same job store the
  // spawner refuses a second cut on (`liveJobsInTree`), so "a live agent stands in that tree" has one meaning in one
  // place. The run that filed the note is left out: its own tree is never the counterpart (the book resolves a target
  // that names the reporting tree as `same-tree` before it asks about absence).
  //
  // Each entry carries the path, the branch and the directory name, because those are the three spellings a worker's
  // COLLISION line uses to name a tree (lib/collisions.js `targetNamesLiveAgent` matches all three).
  liveAgentTrees({ exceptId = null } = {}) {
    const out = [];
    let jobs = [];
    try {
      jobs = this.jobs ? [...this.jobs.values()] : [];
    } catch {
      return out;
    }
    for (const j of jobs) {
      if (!j || !isLiveJobStatus(j.status) || (exceptId && String(j.id) === String(exceptId))) continue;
      const path = String(jobTreePath(j) || "").replace(/\\/g, "/");
      if (!path) continue;
      out.push({ path, branch: j.branch || j.tree?.branch || null, name: path.split("/").filter(Boolean).pop() || null, runId: j.id || null });
    }
    return out;
  }

  // A worker's own COLLISION lines, filed against ITS tree (lib/collisions.js `recordNote`). Parsed exactly like the
  // QUEUE and MESSAGE markers: a leading marker, one pipe. Nothing here decides anything - the note is evidence, and
  // when its target resolves to another live row of this project the pair goes through the same assistants-first sweep
  // a detected one does. A target that names no row is settled against the job store: no board row AND no live agent
  // in a tree the target names is a VERDICT (resolved by absence, asking nobody), while a target that names a live
  // agent's tree still goes to the reader, because that tree is exactly what the board has not scanned. A line that
  // begins with the marker and has no pipe is SAID OUT LOUD rather than dropped: a worker that wrote a collision note
  // the panel could not read must not be left believing it was filed.
  //
  // The mark is set only when there was something to read, on the same rule as `harvestReview`: a run measured at boot
  // with no final word can still record its real note when the gateway confirms it completed.
  harvestCollisions(j, tree = null) {
    if (!this.collisions || !j) return null;
    const text = String(j.finalMessage || "");
    const lines = parseCollisionLines(text);
    const broken = brokenCollisionLines(text);
    if (!lines.length && !broken.length) return null;
    if (j.collisionsHarvested) return null;
    const treePath = tree?.path || jobTreePath(j) || j.worktreePath || null;
    if (!treePath) return null;
    j.collisionsHarvested = true;
    const project = j.project || j.projectName || null;
    let rows = [];
    let queues = [];
    try {
      const ctx = typeof this.collisionContext === "function" ? this.collisionContext() : null;
      rows = (ctx && Array.isArray(ctx.rows) ? ctx.rows : null) || (typeof this.getRows === "function" ? this.getRows() || [] : []);
      queues = ctx && Array.isArray(ctx.queues) ? ctx.queues : [];
    } catch {
      rows = [];
      queues = [];
    }
    const noted = [];
    // THE ABSENCE QUESTION'S OWN INPUT, read once for the whole message: the trees a live run is standing in, minus
    // this run. `null` when the store could not be read - the book then keeps the note with the reader rather than
    // claiming an absence nothing checked for.
    let liveAgents = null;
    try {
      liveAgents = typeof this.liveAgentTrees === "function" ? this.liveAgentTrees({ exceptId: j.id }) : null;
    } catch {
      liveAgents = null;
    }
    for (const line of lines) {
      // Resolved once by the book itself, against the queue rows and the worktrees, so a note that names THIS tree or
      // names nothing keeps its own answer instead of being forced into a pair. `other` stays as the older seam (a row
      // already resolved by the harvester) and the book checks it against the reporting tree rather than trusting it.
      const other = resolveCollisionTarget(rows, line.target, project);
      let out;
      try {
        out = this.collisions.recordNote({
          project,
          treePath,
          branch: tree?.branch || null,
          head: tree?.head || null,
          target: line.target,
          text: line.text,
          runId: j.id || null,
          thread: j.thread || null,
          other,
          rows,
          queues,
          liveAgents,
        });
      } catch (e) {
        this.push(j, { kind: "raw", text: `⚠ the COLLISION note was NOT read - ${String((e && e.message) || e)}` });
        continue;
      }
      if (out.saved) {
        noted.push(out);
        if (out.line) this.push(j, { kind: "dim", text: out.line });
      } else {
        this.push(j, { kind: "raw", text: `⚠ the COLLISION note was NOT recorded - ${out.error || "the collision store could not be written"}` });
      }
    }
    for (const bad of broken) {
      this.push(j, { kind: "raw", text: `⚠ a COLLISION line could not be read (it needs a target and a sentence after one pipe): ${bad}` });
    }
    return { noted: noted.length, broken: broken.length };
  }

  // ---- the run ledger (queue row 1265) -------------------------------------------------
  // THE RUNS THIS PANEL POSTED, regardless of what its card store still carries. Four readers, one record:
  //   * `noteRunHold` writes an entry the moment the gateway accepts a POST (`armAcceptedRun`), synchronously,
  //     before the card is emitted or the store is written;
  //   * `heldRunInTree` answers the cut and the SPAWN pre-flight: it asks the runs API about each entry that names
  //     this tree, RELEASES the ones the gateway says have ended, and returns the first one still executing;
  //   * `sweepRunHolds` is the same read over every entry, run at boot, so an entry cannot outlive its run;
  //   * `releaseRunHold` is the panel's own ending (a settle, a gone run) clearing the entry without asking.
  // The rule the block exists for: a tree is free only when BOTH sources agree, and the ledger is what lets the
  // second source be asked at all when the job store has already forgotten the run.

  /** Write the entry for a run the gateway just accepted. Returns the entry, or null for a run with no run id. */
  noteRunHold(j) {
    if (!j) return null;
    // The SAME tree accessor every held-tree check compares with (lib/job-trees.js `jobTreePath`), kept in its own
    // case: the entry is also what a rebuilt card names as its cwd, and a lowercased Windows path is a path a Linux
    // reader cannot open.
    const entry = ledgerEntryOf({ ...j, tree: jobTreePath(j) || j.tree || j.worktreePath || j.cwd || "" });
    if (!entry) return null;
    return this.runLedger.note(entry);
  }

  /**
   * THE HOLD WRITTEN BEFORE THE POST (queue row 1808). A run exists in the gateway the moment that gateway admits the
   * request, and the panel's ack-time entry is written only after the answer comes back - so a panel that dies while
   * the POST is in flight leaves a run executing with no card and no ledger entry, and the next start reads the tree
   * free. Measured 2026-12-31: two agents ran in one worktree for an hour and one committed the other's files.
   *
   * This is called by `create()` with the job, the session it is about to name and the run's directory: everything a
   * tree refusal needs is known before the gateway is asked. The entry is keyed `pending:<job id>`, so the ack
   * replaces it in place (`armAcceptedRun`) and a POST that threw removes it (`releasePostHold`).
   */
  notePostHold(j, { sessionId = "", cwd = "" } = {}) {
    if (!j) return null;
    const identity = gatewayIdentity();
    let door = null;
    try {
      door = this.doorFor(j) || null;
    } catch {
      door = null;
    }
    const entry = postHoldEntryOf({
      jobId: j.id,
      thread: j.thread || sessionId,
      session: sessionId || j.sessionId || "",
      tree: jobTreePath(j) || j.worktreePath || j.ownerPath || cwd || "",
      branch: j.branch || "",
      projectPath: j.projectPath || "",
      gateway: door ? { profile: door.profile ?? null, base: door.url ?? null } : null,
      gatewayPid: identity?.pid ?? null,
      gatewayStart: identity?.startTime ?? null,
      assistant: j.assistant === true,
      assistantId: j.assistantId || null,
      title: j.title || "",
    });
    if (!entry) return null;
    return this.runLedger.note(entry);
  }

  /** The POST answered (or never left): the pending entry goes, so the tree is held by nothing but a real run id. */
  releasePostHold(jobId, why = "") {
    const id = pendingRunId(jobId);
    if (!this.runLedger.entryFor(id)) return false;
    const gone = this.runLedger.release(id, why);
    if (gone) this.onLog(`run ledger: the hold for job ${String(jobId || "")} no longer holds its tree (${why || "released"})`);
    return gone;
  }

  /** The run is over as far as this panel is concerned: drop its entry so its tree stops being held. */
  releaseRunHold(runId, why = "") {
    const id = String(runId || "").trim();
    if (!id) return false;
    const had = Boolean(this.runLedger.entryFor(id));
    const gone = this.runLedger.release(id, why);
    if (gone && had) this.onLog(`run ledger: run ${id} no longer holds its tree (${why || "released"})`);
    return gone;
  }

  /** Every ledger entry naming this tree, without asking anything. Read-only, for a card, a report or a test. */
  heldRunsInTree(tree) {
    return this.runLedger.inTree(tree);
  }

  /**
   * THE PANEL'S OWN RECORD FOR THE RUN A LEDGER ENTRY NAMES (queue row 1329), or null.
   *
   * The ledger records a run rather than a card, so an entry carries the job id the run was posted as. A card that
   * survived a restart is the panel's own liveness reading for that run - the one `isLiveJobStatus` and the third
   * state are written on - and the hold must read it instead of asking the gateway alone: on 2026-12-20 four runs read
   * `interrupted` with `endedAt` set in the store while the gateway answered `unknown` for all four, and the hold
   * called each of them live. The RUN ID is the stronger key; the job id answers only a record whose own run id is
   * empty, so a reused id cannot hand this run another run's verdict.
   */
  storeRecordOfRun(runId, jobId = null) {
    const id = String(runId || "").trim();
    const wanted = String(jobId || "").trim();
    if (id) {
      for (const j of this.jobs.values()) {
        if (j && String(j.runId || "").trim() === id) return j;
      }
    }
    if (wanted && this.jobs.has(wanted)) {
      const j = this.jobs.get(wanted);
      if (j && !String(j.runId || "").trim()) return j;
    }
    return null;
  }

  /** What GET /api/stats serves: the file, the count, and each entry a run still holds. */
  runLedgerState() {
    return this.runLedger.state();
  }

  /**
   * One ledger entry, put to the runs API AND read against the panel's own record for the same run. The single read
   * both the cut and the pre-flight are built on, so they can never disagree about whether a run is still executing.
   *
   * BOTH SOURCES, ONE VERDICT (queue row 1329). The store is read FIRST because it is the liveness the board draws,
   * and a TERMINAL record frees the tree even when the gateway only shrugs (`unknown`) - that is the re-attach check a
   * person does by hand. The gateway is still asked on every call, live or not, so the answer can name which field
   * decided instead of leaving the reader to guess.
   * @returns {Promise<{entry:object, run:object, store:object|null, ended:boolean, status:string|null, why:string, judgedBy:string|null}>}
   */
  async askHeldEntry(entry) {
    // A POST THE PANEL NEVER SAW ANSWERED (queue row 1808). There is no run id to ask about, so the entry cannot be
    // resolved by the runs API - it is judged by its own window. While it is inside the window the tree is HELD: a
    // gateway that admitted that request is executing a run in it. When the window passes, no answer is ever coming
    // and the record is released with a line, because an entry nothing can confirm must not block a tree for ever.
    if (entry && (entry.pending === true || isPendingRunId(entry.runId))) {
      const at = Date.parse(entry.at || "") || 0;
      const age = at ? Date.now() - at : POST_HOLD_MS + 1;
      const ended = age > POST_HOLD_MS;
      const minutes = Math.round(POST_HOLD_MS / 60000);
      const where = `job ${entry.jobId || "?"}${entry.thread ? ` on thread ${entry.thread}` : ""}`;
      return {
        entry,
        run: { runId: entry.runId, read: false, gone: false, status: "" },
        store: null,
        ended,
        status: ended ? "unacknowledged" : "posted",
        why: ended
          ? `the POST for ${where} was never answered and is past the ${minutes}-minute hold a POST gets`
          : `the POST for ${where} was never answered - the gateway may still be executing it`,
        judgedBy: "post-hold",
      };
    }
    const store = storeRunVerdict(this.storeRecordOfRun(entry.runId, entry.jobId));
    const run = await this.runStateOf(entry.runId, { gateway: entry.gateway || null });
    const verdict = runEndedForHold({ ...run, runId: entry.runId }, { store });
    return { entry, run, store, ended: verdict.ended, status: verdict.status || null, why: verdict.why, judgedBy: verdict.judgedBy || null };
  }

  /**
   * EVERY LEDGER ENTRY NAMING THIS TREE, EACH PUT TO THE RUNS API, AND NOTHING RELEASED (queue row 1265). This is the
   * read-only half: the SPAWN pre-flight lives under a rule that it writes nothing, so it reports what it found and
   * leaves the release to the cut and the boot sweep. `ended` says whether the gateway has answered that the run is
   * over, so a caller can tell a HOLDER from a STALE ENTRY without a second read.
   */
  async heldRunState(tree) {
    const out = [];
    for (const entry of this.runLedger.inTree(tree)) out.push(await this.askHeldEntry(entry));
    return out;
  }

  /**
   * THE TREE, ASKED OF THE SECOND SOURCE (queue row 1265). No live card holds this tree, so the question is whether a
   * run the job store has forgotten is still executing in it. One read per ledger entry naming the tree - the panel's
   * own record for the run and the runs API, through `askHeldEntry`:
   *
   *   ENDED     a terminal card in the job store, a terminal status, the gateway's own `unknown` word, or a 404 from
   *             the door that accepted it (`runEndedForHold`): the entry is RELEASED, with the answer on the log line,
   *             and the walk goes on. This is the half that stops a tree being held for ever by a run that ended -
   *             including the four trees of 2026-12-20, whose cards read `interrupted` while the gateway said `unknown`.
   *   UNANSWERED  the read failed, a 5xx, or an unserved profile: the entry keeps holding. Silence is not proof.
   *
   * @returns {Promise<object|null>} the first holder still executing (with its `entry`, `run`, `store` and `judgedBy`), or null.
   */
  async heldRunInTree(tree) {
    for (const entry of this.runLedger.inTree(tree)) {
      const asked = await this.askHeldEntry(entry);
      if (asked.ended) {
        this.releaseRunHold(entry.runId, asked.why);
        continue;
      }
      return asked;
    }
    return null;
  }

  /**
   * The same read over EVERY entry, for the boot and for anything that wants the file to be honest about its runs.
   * `kept` names the entries still holding a tree, so a caller can report them instead of guessing. Both sources are
   * read per entry (`askHeldEntry`), so a terminal card frees its tree at boot even when the gateway answers `unknown`
   * (queue row 1329).
   */
  async sweepRunHolds({ why = "boot" } = {}) {
    const released = [];
    const kept = [];
    for (const entry of this.runLedger.entries()) {
      const asked = await this.askHeldEntry(entry);
      if (asked.ended) {
        this.releaseRunHold(entry.runId, asked.why);
        released.push({ runId: entry.runId, tree: entry.tree || null, status: asked.status || null, why: asked.why, judgedBy: asked.judgedBy || null });
      } else {
        kept.push({ runId: entry.runId, tree: entry.tree || null, why: asked.why, judgedBy: asked.judgedBy || null });
      }
    }
    if (released.length) this.onLog(`run ledger: ${why} released ${released.length} run(s) no gateway is executing, ${kept.length} still holding a tree`);
    return { released, kept };
  }

  // ---- run lifecycle -------------------------------------------------------------------
  async create(opts = {}) {
    const prompt = String(opts.prompt ?? "").trim();
    if (!prompt) throw new Error("prompt is required");
    // THE RUN BUDGET, REFUSED BY NAME AT THE LAST DOOR (queue row 915). A card that states one that is not a positive
    // number of seconds is refused here rather than recorded as null: a null budget is a run that dies at the panel
    // default while the reader believes it was given more time. `undefined`, null and empty mean the card stated none,
    // which is a different fact and stays the panel default (lib/run-budget.js).
    const statedBudget = opts.budget;
    if (statedBudget !== undefined && statedBudget !== null && statedBudget !== "" && budgetSeconds(statedBudget) === null) {
      const err = new HttpError(400, budgetRefusal(statedBudget));
      err.code = "budget-not-positive";
      err.errorKind = ERROR_KIND_REFUSED;
      err.reason = budgetRefusal(statedBudget);
      throw err;
    }
    // One conversation per thread: turns share the thread name, so the gateway continues the same
    // session and the UI can group them into a single card.
    const thread = opts.thread || makeThreadName(prompt);
    // ONE WORKER PER TREE, enforced where the run would start, with the DISRUPTION exception the reader settled on
    // 2026-11-25 (docs/using-the-board.md, "Worktree reuse"). A SPAWN IN that names a tree a live run already holds
    // is refused here - before a record is written and before anything is cut - naming the thread that holds it.
    // The tree then moved under the first worker: three runs were wasted in one night, each one reporting work that
    // a second agent had already made stale. `existing` and `reply` are the two shapes that run in a tree that
    // already stands; a fresh worktree has no tree yet to collide with, and the assistant's own board-reading turn
    // (`anchorCwd: false`) is not an agent in a tree at all.
    //
    // THE EXCEPTION, and the only one: a NEW agent may go into the SAME tree, and a reply may return to it, once the
    // old run resolves DEAD through the runs API. The panel's own card is not proof - the stale chip is a card that
    // still says running - and a missing run is not proof either (lib/reuse-policy.js `runVerdict`). A live run keeps
    // the ordinary refusal, word for word, because lib/spawn-check.js `heldTreeRefusal` is the sentence the
    // pre-flight route already answers with. There is NO clean-tree requirement: a disrupted tree is dirty with the
    // previous run's work by definition, and the new agent is briefed to read it before it overwrites anything.
    let reissue = null;
    if (opts.anchorCwd !== false && (opts.existing || opts.reply)) {
      const tree = opts.ownerPath || opts.resumeDir || opts.cwd || "";
      const holder = liveJobsInTree([...this.jobs.values()], tree)[0] || null;
      // THE SECOND SOURCE, ASKED WHEN THE FIRST SAYS FREE (queue row 1265). The store above answers from cards, and a
      // card can be gone while its run is not: at 13:47Z on 2026-12-18 the store carried only two cancelled records
      // while the gateway was executing two runs this panel had posted, so both trees read free and a second worker
      // was let into each. The run ledger remembered those runs, and this read is what turns that memory into the
      // refusal the cut should have given: the runs API is asked about every entry naming this tree, entries it says
      // have ENDED are released, and one it says is still executing refuses the cut BY NAME, saying which source
      // answered. Nothing here weakens the card check above: it runs only when no live card holds the tree.
      const runHold = holder ? null : await this.heldRunInTree(tree);
      if (runHold) {
        const check = heldRunTreeRefusal({ tree, entry: runHold.entry, run: runHold.run, store: runHold.store, verdict: runHold });
        const err = new HttpError(409, sentenceOf(check));
        err.code = "tree_busy";
        err.errorKind = ERROR_KIND_REFUSED;
        err.reasonCode = check.code;
        err.reason = check.reason;
        err.holder = { id: runHold.entry.jobId || null, thread: runHold.entry.thread || null, status: check.found.status, runId: runHold.entry.runId, source: check.source, judgedBy: check.found.judgedBy || null };
        err.remedy = check.remedy;
        throw err;
      }
      if (holder) {
        const run = holder.runId ? await this.runStateOf(holder.runId) : null;
        const check = reissueRefusal({ tree, holder, run });
        if (check) {
          // `tree_busy` stays the code other code reads (lib/assistant.js journals a refused SPAWN on it); the
          // specific reason rides beside it rather than replacing it. `errorKind` marks it the policy refusal it is:
          // nothing was cut and nothing was wrong with the disk (lib/cut-refusal.js).
          const err = new HttpError(409, sentenceOf(check));
          err.code = "tree_busy";
          err.errorKind = ERROR_KIND_REFUSED;
          err.reasonCode = check.code;
          err.reason = check.reason;
          err.holder = { id: holder.id, thread: holder.thread, status: holder.status };
          err.remedy = check.remedy;
          throw err;
        }
        // Allowed. The record says which run it was and that the runs API called it dead, and a NEW agent's brief
        // carries the paragraph that names the work already in the tree. A reply is the re-attach half of the same
        // case and continues the session that already knows it, so it is not told again.
        if (!opts.reply) {
          const verdict = runVerdict(run);
          reissue = {
            case: "disruption",
            tree: String(tree || "").replace(/\\/g, "/").replace(/\/+$/, ""),
            prior: {
              job: String(holder.id),
              thread: holder.thread || null,
              runId: String(holder.runId || "") || null,
              status: verdict.status || null,
              dead: true,
            },
            brief: priorWorkBrief({ tree, holder, run }),
          };
        }
      }
    }
    // ---- a tree that is not FIT for a new worker --------------------------------------------------------
    // The other half of queue row 401. A plain SPAWN reused `.worktrees/row-677-...` (weeks old, three uncommitted
    // PNGs) and the worker started on top of nobody's committed work. The reuse recommendation now skips a STALE tree
    // (lib/spawn-reuse.js), and a SPAWN IN that NAMES a stale one is refused here, BY NAME, before a record or a run
    // exists - the same place, and the same shape, as the held-tree refusal above.
    //
    // A DIRTY TREE IS NOT REFUSED (queue row 989, the reader's direction 2026-12-05): starting a worker in a dirty
    // tree is how an interrupted run's work is picked up, so the files are a WARNING that names them and the cut goes
    // ahead with a brief that says to read what is there. The one-live-agent refusal above is what still stops a
    // second worker in the same tree.
    //
    // The exclusions are unchanged, each deliberate:
    //   - a DISRUPTION re-issue (`reissue` set above) goes back into a tree that is dirty by definition; the reader
    //     settled that case and lib/reuse-policy.js says so in its own words.
    //   - a REPLY continues the session that already knows the tree.
    //   - a CONTINUATION the panel resumes into a known tree (`resumeDir`: a reply, or a clarify answer that asked for
    //     a fresh session) is the same work in the same tree, dirty with that work by definition.
    //   - the project's own CHECKOUT (`baseCheckout`) is the tree the reader works in; its dirt is theirs.
    let dirtyResume = null;
    // WHAT THE FITNESS READ ALREADY ANSWERED (queue row 1642): the commit the tree stands on and the branch it is on.
    // Both are read again later in this same start - the base by `headSha`, the branch by `parentBranchFor` - and a
    // start is a budget of git children, so the answers are handed on instead of paid for twice. They are reused
    // WITHIN ONE START only, never across a fetch or a cut: nothing between this read and their use moves the tree.
    let fitnessRead = null;
    if (opts.anchorCwd !== false && opts.existing && !opts.reply && !opts.resumeDir && !reissue && !opts.baseCheckout) {
      const tree = opts.ownerPath || opts.resumeDir || opts.cwd || "";
      const mainBranchName = String(opts.mainBranch || "").trim() || "main";
      const fitness = await this.treeFitness(tree, { mainBranch: mainBranchName });
      fitnessRead = fitness;
      const unfit = treeFitnessRefusal({
        path: tree,
        branch: fitness.branch || opts.branch || null,
        dirty: fitness.dirty,
        behind: fitness.behind,
        ahead: fitness.ahead,
        main: mainBranchName,
        mainRef: fitness.mainRef,
      });
      if (unfit) {
        const err = new HttpError(409, sentenceOf(unfit));
        err.code = "tree_unfit";
        // A POLICY REFUSAL: the tree's own state (a base main left far behind) is what refused the worker, so nothing
        // was cut and nothing failed on disk. The message stays the sentence the pre-flight route answers with,
        // because the route and the cut must say one thing; the SURFACES add the refused marker
        // (lib/cut-refusal.js `refusedLine`), and `errorKind` is what the store keeps.
        err.errorKind = ERROR_KIND_REFUSED;
        err.reasonCode = unfit.code;
        err.reason = unfit.reason;
        err.remedy = unfit.remedy;
        throw err;
      }
      // THE WARNING, with the files named (queue row 989). The run was given permission above only after the
      // held-tree check answered no live run, so a dirty tree here is exactly the resume the reader asked for.
      dirtyResume = resumeTreeOf({ tree, fitness });
    }
    const siblings = [...this.jobs.values()].filter((x) => x.thread === thread);
    // ---- a repair turn must not continue a session the gateway has lost --------------------------------
    // The fence that kills a turn is per SESSION and outlives the gateway process that raised it, so a repair that
    // re-posts `session_id: <thread>` is accepted and then never claimed: the card reads `queued` with
    // `execution_generation: null` for ever and the reader waits for an answer that cannot start. The thread is the
    // panel's card id; the SESSION is the gateway's, and this is the one place the two are allowed to differ.
    //
    // When the session this turn would continue is lost, the turn opens a NEW one — same tree, same prompt (the
    // caller's prompt is untouched) — and says so on the card. A turn that merely timed out, crashed, or was killed
    // by the panel cap is NOT this: its session is healthy, and its retry stays a warm continuation.
    const continuing = Boolean(opts.reply) || siblings.length > 0;
    const priorSession = this.sessionFor(siblings) || thread;
    const lost = continuing ? await this.lostSessionOf(siblings, priorSession) : null;
    const sessionId = lost ? makeThreadName(prompt) : priorSession;

    const reasoningEffort = reasoningEffortForTurn(opts, siblings);
    const modelOptions = reasoningModelOptions(reasoningEffort);
    // Sending the drafted steer (or any reply) answers it: the offer to send it is gone once it has been sent.
    // A turn somebody ELSE started does not answer it. This loop used to clear the hold on ANY new turn of the
    // thread, so a MESSAGE a superior injected as the next turn (`Assistant.say`) erased the reader's queued
    // input before it was ever sent: the same `create()` that carries every other turn's context dropped this
    // one silently, with no journal line and nothing left in the box. A steer the gateway handed back is
    // reader-queued input: the injection is a turn IN FRONT of it, not an answer to it, so the hold is carried
    // onto the new turn (the card reads `pendingSteer` off the newest turn, which is what keeps the draft
    // offered) and goes out after the injection. The reader's own turn still answers it - their text either IS
    // the hold being sent or supersedes it - and every other copy is cleared, so one hold is never offered twice.
    const heldBy = siblings
      .filter((s) => s.pendingSteer && String(s.pendingSteer.text || "").trim())
      .sort((a, b) => (b.turn || 0) - (a.turn || 0))[0] || null;
    let carrySteer = null;
    if (heldBy) {
      const held = String(heldBy.pendingSteer.text || "").trim();
      // Not the reader: a superior's MESSAGE, a subagent delivery the panel collected, or the panel's own wake.
      const injected = Boolean(opts.origin) || Boolean(opts.assistant);
      if (injected && prompt !== held) carrySteer = { ...heldBy.pendingSteer, text: held };
      for (const s of siblings) {
        if (!s.pendingSteer) continue;
        s.pendingSteer = null;
        this.emit(s);
      }
    }
    // The record itself is lib/jobs/job-record.js (row 644): 95 lines, one read of the instance in it. `model` is
    // resolved here and handed in, because modelFor is per-instance state a module cannot hold.
    const j = jobRecord({
      opts, prompt, thread, siblings, sessionId, priorSession, lost, carrySteer, reissue, resume: dirtyResume, reasoningEffort,
      model: opts.model || this.modelFor(thread) || null,
    });
    this.jobs.set(j.id, j);
    this.revision += 1;

    let cwd = opts.cwd || this.config.defaultCwd || process.cwd();
    // The directory the run was STARTED from — the project, not the tree `-w` used to be given.
    // The board needs it to place the new worktree under its own row before a discovery pass.
    j.projectPath = cwd;

    // ---- WHICH GATEWAY PROFILE SERVES THIS RUN (queue row 1027) -------------------------------------
    // Resolved HERE, before a tree is cut and before anything is sent, because it decides WHERE the run is posted
    // and with WHICH key: a profile that the gateway does not serve (or whose own .env carries no API_SERVER_KEY) can
    // never run, and cutting a tree for it would be work the reader would have to undo.
    //
    // The NAME comes from the caller when it states one (a drill, a test), else from the settings.json of the
    // assistant that owns this run - the field the reader assigns (lib/gateway-profile.js). "" means the default
    // profile, which is what every run before this field existed used, so an install that assigns nothing sends a
    // byte-identical request to what it sent before.
    //
    // A REFUSAL IS BY NAME AND IS NOT A FALLBACK. The card records the profile it was refused FOR, the gateway's own
    // refusal code and sentence, and the run stops here: no SPAWN into the default base, no silent "it ran
    // somewhere". `errorKind: "refused"` is the panel's word for a rule that said no (lib/cut-refusal.js), so every
    // surface that already draws a refused run draws this one too.
    const wantedProfile = pickGatewayProfile(
      opts.gatewayProfile !== undefined
        ? opts.gatewayProfile
        : typeof this.gatewayProfileFor === "function"
          ? this.gatewayProfileFor(opts.assistantId || (typeof this.assistantIdForJob === "function" ? this.assistantIdForJob(j) : null))
          : "",
    );
    j.gateway = { profile: wantedProfile || DEFAULT_GATEWAY_PROFILE, base: null, refused: null };
    try {
      const door = resolveGatewayProfile(wantedProfile, { listener: this.panelDoor().url });
      j.gateway.profile = door.profile;
      j.gateway.base = door.base;
    } catch (err) {
      if (!err || err.refusal !== true) throw err;
      j.gateway.refused = { status: Number(err.status) || null, code: String(err.code || "refused"), message: String(err.message || err) };
      j.status = "failed";
      j.errorKind = "refused";
      j.errorCode = "profile_refused";
      j.error = j.gateway.refused.message;
      j.endedAt = new Date().toISOString();
      this.push(j, { kind: "raw", text: `gateway profile "${j.gateway.profile}" was refused: ${j.error} - nothing was cut and nothing was sent` });
      this.finalise(j);
      this.emit(j);
      return this.summary(j);
    }
    // The card says the door only where it is not the ordinary one: a dim line on every default run would be the
    // panel default repeated as if the reader had chosen it, which is the noise the row's own budget chip refuses.
    if (j.gateway.profile !== DEFAULT_GATEWAY_PROFILE) {
      this.push(j, { kind: "dim", text: `⇢ gateway profile ${j.gateway.profile} - this run is served at ${j.gateway.base}, with that profile's own key read at use time` });
    }

    // ---- THE SPAWN GATE, ON THIS RUN'S OWN DOOR (queue row 1029) --------------------------------------
    // The model-options check is a question about the gateway that will serve THIS run, so it is asked at the run's
    // own base with the run's own key: a profile run gated on the listener's answer would pass a build check the
    // profile cannot honour, and a refused profile has already stopped above with no request going out.
    // A refusal throws before a tree is cut, and the record it made is dropped with the throw: nothing was posted,
    // so no card may claim a turn that never existed.
    if (modelOptions) {
      const transport = await this.readCapabilities(this.doorFor(j));
      if (!transport.reachable || !transport.capabilities?.modelOptions) {
        this.jobs.delete(j.id);
        this.revision += 1;
        throw new HttpError(503, "the Hermes gateway does not advertise model_options; per-agent reasoning cannot be applied");
      }
    }
    // The clarify-route probe is a network round trip independent of the worktree creation below. Start it here and
    // await it where its hint is read, so the two round trips overlap instead of stacking in the serial pre-POST
    // path. It asks the same door (queue row 1029), so the route is reported from the base this run will use.
    const clarifyProbe = this.proveClarifyRoute({ door: this.doorFor(j) });
    void clarifyProbe.catch(() => {});
    // The branch this run's tree was cut FROM, when this run is what cut it: read inside makeWorktree, at the one
    // instant the answer exists (see there), and handed to the paragraph below. null for a run in a tree that
    // already stood — that one is answered from the cut record or from git.
    let cutParent = null;
    // …and the KIND that cut recorded (lib/branch-kind.js `planCut`): turnover for a child of a turnover branch,
    // research or implementation for a cut from main, decided by the brief. The landing paragraph below reads it so
    // a research tree is never told to merge and an implementation tree is never told to open a pull request.
    let cutKind = null;
    // …and whether the reader's answer already lifted that kind: a cut made with `landing: true` records the kind with
    // `lifted`, and a lifted tree's paragraph is the parent's own case, never the kind's "do not push" one.
    let cutLifted = false;
    // …and the policy the guard for that tree was installed with (the project's, not the global), as a fallback for
    // a caller that did not hand one to `create`.
    let cutPolicy = null;
    // The project's configured TURNOVER BRANCH, when it has one. The reader names it in the project settings
    // (routes/project-turnover.js); here it is the answer that makes a cut start from it instead of from whatever the
    // checkout happens to be standing on. A caller may hand it over (a test, a tool); otherwise it is read from the
    // project record server.js injects as `turnoverBranchFor`. A cut that names a task or initiative id (`turnoverKey`)
    // asks the same lookup for THAT key's branch first: a project under `one-per-feature` has one turnover branch per
    // key, and a cut for the key must find it rather than the project's first branch.
    const turnoverKey = String(opts.turnoverKey ?? "").trim();
    const configuredTurnover =
      String(opts.turnoverBranch ?? "").trim() ||
      (opts.project && typeof this.turnoverBranchFor === "function" ? String(this.turnoverBranchFor(opts.project, turnoverKey) || "").trim() : "");
    // WHICH BASE-REF KIND this cut is made on. `local-turnover` is the third kind and it does NOT fall back: the
    // resolver refuses and asks when no branch passes its three tests. A project that names a turnover branch and
    // states no kind keeps the behaviour it has today (that branch is the parent), which is why the named case is
    // derived rather than required on every config row.
    const configuredBaseKind =
      String(opts.baseRefKind ?? "").trim() ||
      (opts.project && typeof this.baseRefKindFor === "function" ? String(this.baseRefKindFor(opts.project) || "").trim() : "") ||
      (configuredTurnover ? "turnover" : "checkout");
    // What the cut actually FOUND: the name and whether the branch is remote-backed. Null when the config names a
    // branch that exists nowhere, or when no cut happened (an existing tree).
    let cutTurnover = null;
    // …and whether this cut took the local-turnover kind, so the brief can carry the fleet rule below.
    let cutBaseKind = null;
    // The parent a caller NAMED for this cut (`SPAWN FROM <ref> <project>`): a branch, a tag or a commit that has to
    // exist in the project's repo. Empty for every cut that lets the project's own setting decide.
    const namedFrom = String(opts.from ?? "").trim();
    // …and the QUEUE ROW that pre-lifted this cut, when a SPAWN carried one (`preLiftedBy: "row 186"`). It travels
    // with the cut record, and it separates two things `landing: true` otherwise means at once: a record written
    // LIFTED (what a person's kind-lift does, and what lets the worker's push past the research refusal) and a run
    // STARTED TO LAND (the merge flow's own, whose guard allows a push outright). A row pre-lift is the first only:
    // its guard keeps the ordinary controls, and the worker's paragraph stays the parent's, which knows the project's
    // turnover branch and push policy. Null means no row named this cut.
    let cutPreLiftedBy = null;
    // A run needs a directory, so a fresh agent needs its tree before the request goes out.
    if (!opts.reply && !opts.existing && opts.worktree !== false) {
      j.worktree = j.worktree || path.basename(cwd);
      try {
        const repoDir = cwd;
        cutPreLiftedBy = String(opts.preLiftedBy ?? "").trim() || null;
        const made = await this.makeWorktree(cwd, prompt, { run: j.id, thread: j.thread, project: opts.project || null, title: opts.title || null, phrase: opts.phrase || null, turnoverBranch: configuredTurnover || null, turnoverKey: turnoverKey || null, queueRow: Number(opts.queueRow) > 0 ? Number(opts.queueRow) : null, rowOnly: opts.rowOnly === true, todos: Array.isArray(opts.todoSeed) ? opts.todoSeed : null, from: namedFrom || null, baseKind: configuredBaseKind, mainBranch: opts.mainBranch || null, landing: opts.landing === true, preLiftedBy: cutPreLiftedBy, statedKind: opts.kind || null, kindCut: opts.kindCut === true, cutBy: String(opts.cutBy ?? "").trim() || null, assistantId: String(opts.assistantId ?? "").trim() || null, remoteWrite: opts.remoteWrite || null, skipFreshBase: opts.skipFreshBase === true });
        cwd = made.path;
        j.branch = made.branch;
        cutTurnover = made.turnover || null;
        cutBaseKind = made.baseKind || null;
        cutKind = made.kind || null;
        // THE READER'S ANSWER, not the panel's: a cut made with `landing: true` under a queue row records `lifted`
        // with `preLiftedBy`, which is the cut's own line and NOT a grant (lib/push-permissions.js `readerLifted`).
        // The paragraph below reads this, so a pre-lifted tree keeps the kind's own hold instead of the parent's
        // "push it and open a pull request".
        cutLifted = Boolean(made.kind && made.localOnly === false && !cutPreLiftedBy);
        // The NAME of the ref the tree was cut from — a string. `made.parent` is the parent book's whole RECORD, an
        // object whose own `parent` is null for a tree cut from main (main is not a branch to roll up into), so it is
        // neither a name nor the answer; `made.startRef` is what `git worktree add` was told, main included, and main is
        // the very parent lib/branch-policy.js needs in order to say "push it and open a pull request".
        cutParent = branchNameOf(made.parentName) || branchNameOf(made.startRef);
        // …unless the record says this start names no LOCAL branch (a remote-tracking ref, a tag): the paragraph's
        // parent case would then tell the worker to merge into `origin/main`, which is not a branch on this machine
        // and cannot be done. The ref and its sha are still recorded; the policy's own sentence stands instead.
        if (made.parent && !made.parent.parent) cutParent = null;
        j.worktreePath = made.path;
        j.ownerPath = made.path;
        j.ownerPending = false;
        // The parent travels on the job too, so the card can say where this tree belongs without a second lookup.
        j.parent = made.parent?.parent || null;
        j.parentSha = made.parent?.parentSha || null;
        j.parentSource = made.parent?.parentSource || "unknown";
        this.push(j, { kind: "raw", text: `worktree created: ${made.path} (branch ${made.branch})` });
        if (j.parent) this.push(j, { kind: "dim", text: `cut from ${j.parent}${j.parentSha ? ` @ ${String(j.parentSha).slice(0, 8)}` : ""} — a roll-up goes back there` });
        else if (made.startRef) this.push(j, { kind: "dim", text: `cut from ${made.startRef} — not a local branch, so this tree has no parent to roll into` });
        // The panel's own worktree creation is the moment the LOCAL ONLY rule needs teeth: `git worktree add` cuts
        // a branch and nothing else (it never pushes and never sets an upstream — verified against git), so the
        // tree starts local, and the pre-push guard goes in HERE so a worker's `git push` meets the panel's
        // permission box instead of the remote. Injected by server.js; a Jobs instance built by a test without one
        // simply does not install anything.
        if (this.afterWorktreeCreate) {
          try {
            const out = await this.afterWorktreeCreate({ repoDir, path: made.path, branch: made.branch, landing: Boolean(opts.landing) && !cutPreLiftedBy });
            // The policy the guard was actually installed with: it is the PROJECT's (a project may override the global),
            // so it is also the one the worker's landing paragraph quotes when the caller did not pass one.
            if (out && out.ok) {
              cutPolicy = out.policy || null;
              this.push(j, { kind: "dim", text: `push guard: ${made.path} is ${out.policy === "allow" ? "allowed to push (this project's policy permits it)" : out.policy === "deny" ? "refused outright (this project's policy denies pushes)" : "local only — a push will ask the panel for permission"}` });
            }
            else if (out && out.error) this.push(j, { kind: "raw", text: `push guard NOT installed: ${out.error}` });
          } catch (e) {
            this.push(j, { kind: "raw", text: `push guard NOT installed: ${String((e && e.message) || e)}` });
          }
        }
        this.emit(j);
        this.emitJobs();
      } catch (e) {
        // THE CUT ASKED RATHER THAN FAILED. The project's turnover policy put the feature's new branch on the permission
        // card; nothing was cut and no run was started, so there is no failed run to describe. The half-made record is
        // dropped and the question handed back as `asked`, which is what `Assistant#startSpawn` parks the queue row on.
        // Recording this as a failure is exactly what left a row queued reading "the run ended failed with no final
        // message" while the card it named had nothing left to resume.
        if (e && (e.code === TURNOVER_ASK_CODE || e.code === FRESH_BASE_ASK_CODE)) {
          this.jobs.delete(j.id);
          this.emitJobs();
          return {
            ok: true,
            asked: true,
            id: null,
            jobId: j.id,
            prompt,
            project: opts.project || null,
            thread: j.thread,
            // The ask's own record: `turnover` is the name the park path reads, and `freshBase` says which question
            // this was so the card and the row's reason can word it. Both carry the same payload.
            ...(e.asked && typeof e.asked === "object" ? { turnover: e.asked, freshBase: e.asked, askKind: e.code } : { askKind: e.code }),
          };
        }
        j.status = "failed";
        // THE TREE THIS CUT MADE IS ON THE RECORD EVEN WHEN THE FAILURE THREW IT (queue row 1799). `makeWorktree`
        // returns the tree only when it finishes; a rule that refused a step AFTER `git worktree add` threw with the
        // tree already on disk, and the failed summary carried no path - so the SPAWN door above could not remove it
        // and the tree stood with no job. The cut's own error carries what it made (`e.cutTree`/`e.cutBranch`), and
        // recording it here is what lets the caller roll the tree back in the same breath.
        if (!j.worktreePath && e && typeof e === "object" && e.cutTree) {
          j.worktreePath = String(e.cutTree);
          j.ownerPath = j.worktreePath;
          j.ownerPending = false;
          if (e.cutBranch) j.branch = String(e.cutBranch);
        }
        // THE TWO FAILURES, WORDED APART (lib/cut-refusal.js). A cut the panel's own rule refused - the root rule, a
        // missing or unknown KIND, a campaign another project files, a turnover branch that already landed, a SPAWN
        // FROM ref that names a commit or nothing - reads as `refused, no tree cut: <the refusal's sentence>`. Only a
        // real failure to MAKE the tree keeps the old wording, because only then is the filesystem the answer. The
        // measured defect (run ee9a73e0) was a root-rule refusal wearing that prefix, which sent a reader at stale
        // worktree entries, duplicate branch checkouts and Windows path length instead of at the sentence that named
        // the fix. `errorKind` is recorded so the store tells the two without reading the sentence.
        const failure = cutFailure(cwd, e);
        j.errorKind = failure.errorKind;
        j.errorCode = failure.errorCode;
        j.error = failure.error;
        // THE REFUSAL'S OWN REASON AND REMEDY travel on the failed record. A keyless SPAWN used to be counted as
        // started off this summary; lib/assistant.js `startSpawn` now refuses it by name, and the card, the audit
        // record and the refusal's rewritten line all read these two fields rather than a paraphrase.
        j.errorReason = String(e?.reason || e?.message || "").trim() || null;
        j.errorRemedy = String(e?.remedy || "").trim() || null;
        j.endedAt = new Date().toISOString();
        this.push(j, { kind: "raw", text: j.error });
        // A spawn that never reached the gateway still finishes: a notice has to be able to say that the run
        // failed before it started, not leave the thread looking like one that never ended.
        this.finalise(j);
        this.emit(j);
        return this.summary(j);
      }
    }
    j.cwd = cwd;

    // The commit this turn starts from: what "left commits" is counted against once it ends. Only the panel
    // can record it - by the time a notice is built the tree may hold new commits, or be gone. A tree this start
    // MEASURED already answers it (queue row 1642): the fitness read's `headSha` is the same commit, read moments
    // earlier in this same start and before any run was posted, so it is handed on rather than read again.
    j.baseSha = fitnessRead?.headSha || (await this.headSha(cwd));

    // Repeat the directory in EVERY run's input: session history survives between turns, but a previous
    // run's tool cwd need not. Sending `cwd` is not proof that the gateway applied it to tools. Keep this
    // safeguard independent of advertised capabilities, without claiming a particular gateway bug is present.
    const where = typeof cwd === "string" && path.isAbsolute(cwd) ? cwd.split("\\").join("/").replace(/\/+$/, "") : null;
    // ---- the worktree's TODO list, on the way in -----------------------------------------------------------
    // Every run that works in a tree is handed that tree's list — WITH ITS IDS, because an agent cannot mark an item
    // done without knowing which number it is — plus the standing instruction to keep it current: add what it
    // discovers, mark what its own work closes, and RECONCILE THE LIST AGAINST ITS OWN COMMITS before it finishes.
    //
    // `opts.todoSeed` is the assistant's acceptance items for this card (a `TODO <text>` line under its SPAWN):
    // they are written to the list FIRST, so the ids the worker is handed are the ids of its own items.
    //
    // It rides AFTER the "Work in …" sentence, which is what keeps it out of the branch's description
    // (lib/descriptions.js strips that wrapper and everything under it) while still being part of the text the run
    // receives. `j.prompt` — what the card shows and what the description is derived from — stays the reader's own
    // brief.
    let todoHere = null;
    if (this.todos && where && opts.anchorCwd !== false) {
      const seed = Array.isArray(opts.todoSeed) ? opts.todoSeed.map((t) => String(t ?? "").trim()).filter(Boolean) : [];
      if (seed.length) {
        const made = this.todos.seed({ project: opts.project || null, path: cwd, texts: seed, by: "assistant", from: "spawn" });
        if (made.length) this.push(j, { kind: "dim", text: `⇢ seeded this tree's TODO list with ${made.length} item(s) from the brief (ids ${made[0].id}..${made[made.length - 1].id})` });
      }
      todoHere = this.todos.forRow(opts.project || null, cwd, { journal: 0 });
    }
    const todoText = where && opts.anchorCwd !== false ? todoBlockText(todoHere, where, opts.project || "") : "";
    // …and, when this project allows it, the paragraph that says a worker may ASK for its tree to go (lib/worktrees.js
    // decides; server.js owns this callback so lib/jobs.js never imports the executor). Same channel as the TODO
    // block — the prompt — because a marker nobody told the model about is a grammar nobody can use.
    const releaseText = where && opts.anchorCwd !== false ? this.releaseBrief?.(opts) || "" : "";
    // …and the paragraph that teaches the DELIVER marker, which rides every tree run whether or not that tree has a
    // list: it is what the reader judges a finished row by. `deliverBrief` is the hook a project would use to switch
    // a different wording on; absent, the panel's own paragraph stands. It is defined HERE, beside `releaseText`,
    // before the template that spreads it — a `deliverText` used above its own `const` is a ReferenceError at the
    // moment a tree run starts, not a missing paragraph.
    const deliverText = where && opts.anchorCwd !== false ? this.deliverBrief?.(opts) ?? DELIVER_BRIEF : "";
    // …and the paragraph that tells a worker what to run while it works and what to save for the PR. Unlike the two
    // above it is CONDITIONAL on the tree's own scripts: it names `npm run test:changed` and `npm run test:module`, so
    // it is only true where package.json carries both. A worker in a Gradle project is briefed exactly as before.
    const testText = where && opts.anchorCwd !== false ? (this.testingBrief ? this.testingBrief(opts, where) : testingBriefFor(where)) || "" : "";
    // …and the paragraph that says how to put a LINK on a question. It sits beside DELIVER because it is the same kind
    // of statement — how to hand the reader something they can open — and it is unconditional for the same reason:
    // every tree run may need to point at a file or a page, whether or not that project uses the board's links.
    const linksText = where && opts.anchorCwd !== false ? this.linksBrief?.(opts) ?? CLARIFY_LINKS_BRIEF : "";
    // …and the paragraph that tells a worker what a FINDING looks like when it is handed over: a self-contained
    // report under docs/reports/, declared on a clarify card as a links entry, with the recommended next steps as
    // that card's choices. It sits beside LINKS because the card is the one LINKS teaches, and it is unconditional
    // for a tree run - any turn may be the one that finds something worth opening. Unconditional in the same
    // structural sense as DELIVER: a turn with no tree gets neither, and the assistant's standard arrives through its
    // standing rules instead (docs/worker-brief-report-cards.md).
    const reportText = where && opts.anchorCwd !== false ? this.reportBrief?.(opts) ?? REPORT_BRIEF : "";
    // …and the paragraph that teaches the COLLISION line: how a worker reports an overlap the scan cannot see yet.
    // Unconditional for a tree run for the same reason DELIVER is - any turn may be the one that notices - and it sits
    // beside the other marker paragraphs because it is the same channel: the prompt.
    const collisionText = where && opts.anchorCwd !== false ? this.collisionBrief?.(opts) ?? COLLISION_BRIEF : "";
    // …and the paragraph that tells a worker how to spend a terminal call: one bounded request per call, no
    // `bash -lc` wrapper, bounded timeouts, the pre-execution guard left alone, and the host's current DNS failures.
    // Unconditional for a tree run (every worker runs commands), with the same hook shape as the others.
    const terminalText = where && opts.anchorCwd !== false ? this.terminalBrief?.(opts) ?? TERMINAL_BRIEF : "";
    // …and the paragraph that says how to reach a REMOTE: ssh for every clone and every remote this run adds, and
    // `git remote set-url` where an existing checkout's origin is https. Unconditional for a tree run (a worker in
    // any project may clone), with the same hook shape as the others. It is the panel-wide lever: `projects[].rules`
    // rides a brief only for the project that wrote it (lib/project-rules.js `projectRulesBlock`), while this reaches
    // every project's workers.
    const gitText = where && opts.anchorCwd !== false ? this.gitBrief?.(opts) ?? GIT_BRIEF : "";
    // ...and the one line that names the repository's own conventions file, only where the tree carries one
    // (`agentsBriefFor`). It sits beside GIT because it is the same kind of fact - how work in THIS repository is
    // done - and it is the only place AGENTS.md is named, since nothing injects that file into a run.
    const agentsText = where && opts.anchorCwd !== false ? this.agentsBrief?.(opts, where) ?? agentsBriefFor(where) : "";
    // ...and the paragraph that says how to NAME a state backup: a short stamp under `backups/`, never an epoch
    // suffix. Unconditional for a tree run (a worker in any project may copy a state file), same hook shape as the
    // others. `stateBackupBrief` is the override.
    const stateBackupText = where && opts.anchorCwd !== false ? this.stateBackupBrief?.(opts) ?? STATE_BACKUP_BRIEF : "";
    // …and the paragraph that says what to do with the INITIATIVE map: after cutting or finishing a tree, attach it
    // where one plainly covers it (the panel's tier decides whether that asks), and raise a clarify card - never a
    // silent write - when the initiative it belongs to does not exist yet. Unconditional for a tree run, like GIT and
    // REPORT: a route nobody is told about is a route nobody calls, and the reader's map is the thing a worker can
    // quietly damage. `worktreeBrief` is the override, the same shape as `gitBrief`.
    const worktreeText = where && opts.anchorCwd !== false ? this.worktreeBrief?.(opts) ?? worktreeBriefFor(opts) : "";
    // …and the paragraph that says how to put a PAGE in front of the reader: through the panel's own open route, or
    // one plain tab, never a scratch-profile browser with `--new-window`. Unconditional for a tree run, because any
    // turn may need to show a page and the brief was silent about it (see PAGE_BRIEF).
    const pageText = where && opts.anchorCwd !== false ? this.pageBrief?.(opts) ?? PAGE_BRIEF : "";
    // ...and the paragraph that makes a container FINDABLE: the two labels and the `--rm` requirement. It is the write
    // half of the teardown (lib/container-teardown.js): the panel can only stop what it can find, and what it finds is
    // `wag.worktree`, so the tree value is written out here as the exact string the settle will match on.
    const containerText = where && opts.anchorCwd !== false ? this.containerBrief?.(opts, where) ?? containerBriefFor({ tree: where }) : "";
    // `anchorCwd: false` is for a turn that is not meant to work in a directory at all (the panel's own
    // assistant reads the board, it never runs a command there), so the sentence would be a lie in its prompt —
    // and so would a tree-kind line, since there is no tree. THAT is what keeps this paragraph off the assistant's
    // own runs, and it is structural rather than a flag somebody has to remember: the assistant is the only caller
    // that asks for a turn with no directory, and a turn with no directory has no tree to land.
    //
    // A run started to LAND keeps the landing line it already had (`WILL LAND: … push it and open a pull request`):
    // a merge agent's instruction is the merge script's, and a second paragraph about its parent would contradict it.
    // Every other worker gets the paragraph for the parent of ITS tree, which lib/branch-policy.js renders from the
    // branch the tree was cut from — read at the cut (above), from the panel's cut record, or from git's own
    // upstream. When none of those can name it, `branchLandingLine` returns "" and the blanket LOCAL-ONLY line
    // stands: the fallback is the rule we already had, never a guessed `main`.
    const landing = opts.remoteWrite === "land" || (opts.landing === true && !cutPreLiftedBy);
    // A stage whose declared artifact is NOT a pull request is local-only BY ITS STAGE, whatever its parent is: its
    // artifact is a file in the tree, so a push of that branch is a remote write nobody asked for (lib/task-pipeline-
    // drive.js says so with `remoteWrite: "local"` when the stage's artifact kind is not `pr`). The parent is not
    // asked for at all — it would not change the answer, and a git call per stage start is a cost for a sentence that
    // cannot move. A `pr` stage and every ordinary worker take the parent's case exactly as they did before.
    const stageLocal = opts.remoteWrite === "local";
    // No tree (the assistant), a run that is already landing, a stage with no PR to land, or one the caller muted: no
    // parent is asked for at all, so those turns pay no git call for a sentence they will not carry.
    const wantsParent = Boolean(where) && opts.anchorCwd !== false && opts.remoteWrite !== "none" && !landing && !stageLocal;
    const parentBranch = wantsParent
      ? await this.parentBranchFor({ tree: cwd, branch: j.branch || fitnessRead?.branch || null, known: opts.parentBranch || cutParent })
      : null;
    // The turnover branch decides the paragraph as well as the cut. A tree this run cut from it already carries the
    // name (`cutTurnover`); a tree an OLDER cut started from main, or a run in an existing tree, is answered by asking
    // git whether the configured branch exists at all. Only a branch git can point at is handed over - a config name
    // that exists nowhere is not evidence, and a paragraph that told a worker to merge into it would fail at the last
    // step. When it is not real, the parent's ordinary case stands (a landing parent may be pushed for, which is
    // exactly the "no turnover branch configured and none on origin" condition).
    let turnoverParent = null;
    let turnoverOnRemote = false;
    // A NAMED parent that is a landing branch is not overridden by the project's turnover branch: the caller asked for
    // a tree cut from main, so the paragraph describes that cut (push it and open a pull request) rather than sending
    // the work to a branch the tree does not start from. A named turnover branch still matches its own case below.
    if (parentBranch && configuredTurnover && (parentBranch === configuredTurnover || (isLandingBranch(parentBranch) && !namedFrom))) {
      const fromCut = cutTurnover && cutTurnover.name === configuredTurnover ? cutTurnover : null;
      const state = fromCut ? { present: true, remote: fromCut.remote === true } : await this.turnoverState(cwd, configuredTurnover);
      if (state.present) {
        turnoverParent = configuredTurnover;
        turnoverOnRemote = state.remote === true;
      }
    }
    // The branch this run works on, named by the caller when it knows it (a pipeline stage carries it from the record;
    // a run in an existing tree is not cut here, so `j.branch` is null until the tree is measured). A paragraph that
    // says "commit on this tree's branch" is true but less useful than the ref the worker can name in its report.
    const runBranch = j.branch || String(opts.branch || "").trim() || null;
    // The project this run belongs to, resolved before the paragraph because the kind's own sentence needs its main
    // branch. But bare (`projectRulesBrief` returns "") for a turn with no directory, and for the assistant.
    const runProject = where && opts.anchorCwd !== false ? projectForRun({ projects: this.config?.projects || [], name: opts.project, tree: where }) : null;
    // THE KIND the paragraph is rendered for, from the cut this run made, else the record a later run in the same tree
    // reads back. A tree with no record gets null, and the parent's own case stands exactly as before. A PIPELINE STAGE
    // THAT DECLARES A PULL REQUEST is excluded on purpose: its artifact is the PR (the stage's own `remoteWrite: "pr"`),
    // and a kind's local landing would contradict the stage it was started for. A stage whose artifact is not a PR is
    // handled by `stageLocal` below, which wins over every kind.
    const kindRec = where ? this.treeKindFor({ tree: cwd, branch: j.branch || null }) : null;
    // …except for a TURNOVER container: it IS the tree a stage's pull request comes from, so its own paragraph is the
    // one that knows the project's landing policy. A stage's non-turnover kinds keep the exclusion.
    const kindForLine = opts.remoteWrite === "pr" && cutKind !== "turnover" ? null : cutKind || kindRec?.kind || null;
    // The LIFT is the reader's answer that this tree may land on the remote. A fresh cut carries it on `made`, and a
    // later turn reads it back off the same record - through `readerLifted`, because a panel PRE-LIFT (`preLiftedBy`
    // set) is the cut's own line and not the reader's grant. A lifted tree gets the parent's paragraph, never the
    // kind's; a pre-lifted one keeps the kind's hold and the ordinary controls.
    const liftedForLine = kindForLine ? (cutKind ? cutLifted : readerLifted(kindRec)) : false;
    const mainForLine = String(opts.mainBranch ?? "").trim() || String(runProject?.mainBranch ?? "").trim() || "main";
    // THE PROJECT'S LANDING POLICY, resolved from the same record the gate paragraph comes from (lib/landing-policy.js):
    // the project's own value, then its remote repository's, then the shipped pr-only. Only a TURNOVER container's
    // paragraph reads it, but the walk is one pure call and asking it here keeps the brief and the header's chip on one
    // answer. Without a project the walk still answers the shipped default, so the paragraph is never wordless.
    const landingForLine = resolveLanding({ project: runProject || {}, gate: this.config || {} }).mode;
    const parentLine = parentBranch
      ? branchLandingLine({ parent: parentBranch, branch: runBranch, kind: kindForLine, lifted: liftedForLine, mainBranch: mainForLine, landing: landingForLine, policy: opts.branchPolicy || cutPolicy, remote: opts.remote, cwd: where, turnoverBranch: turnoverParent, turnoverOnRemote, remoteWrite: opts.remoteWrite, allowPushWithoutAsking: opts.allowPushWithoutAsking === true }, where)
      : "";
    // An EXISTING tree whose parent nobody can name still has a kind on record, and the kind's paragraph does not need
    // the parent: a research tree in a hand-cut tree is still a research tree. Rendered only when the parent's case
    // produced nothing, so the two can never disagree about one tree.
    const kindOnlyLine = !parentLine && kindForLine && where
      ? branchLandingLine({ kind: kindForLine, lifted: liftedForLine, branch: runBranch, mainBranch: mainForLine, landing: landingForLine, policy: opts.branchPolicy || cutPolicy, remote: opts.remote, cwd: where, remoteWrite: opts.remoteWrite, allowPushWithoutAsking: opts.allowPushWithoutAsking === true }, where)
      : "";
    const kindLine =
      opts.anchorCwd === false || opts.remoteWrite === "none"
        ? ""
        : landing
          ? remoteWriteLine(opts, where)
          : stageLocal
            ? branchLandingLine({ localOnly: true, branch: runBranch, policy: opts.branchPolicy || cutPolicy, remote: opts.remote, cwd: where, allowPushWithoutAsking: opts.allowPushWithoutAsking === true }, where)
            : parentLine || kindOnlyLine || remoteWriteLine({ ...opts, branchPolicy: opts.branchPolicy || cutPolicy }, where);
    // THE FLEET RULE, for a run whose tree was cut on the third kind (lib/turnover-base.js). It is a line of its own
    // rather than a fourth wording inside lib/branch-policy.js: the parent's case already says "merge locally", and
    // what this adds is WHICH branch that is, the three tests that found it, and that the child is rolled back by
    // FAST-FORWARD. Absent for every other cut, so no other run's brief changes by a byte.
    const turnoverBaseText =
      cutBaseKind === TURNOVER_BASE_KIND && cutParent ? turnoverBaseBrief({ branch: cutParent, repoDir: where }) : "";
    // Where this run's throwaway files belong, and the habit it replaces. Tagged with the job's own id so two runs
    // never sort their comparisons into the same folder, and stated in the prompt because it is the one channel a
    // run definitely reads; supplying a run body's `cwd` alone is not proof of the tools' actual directory.
    const scratchText = where && opts.anchorCwd !== false ? scratchLine(this.scratchDir, j.id) : "";
    // …and the one line about the MESSAGE the worker is reading: the reader may have pressed a turn's reply arrow, and
    // the brief line is how that handle is resolved. It is computed from the panel's own mount record
    // (`this.turnReadPath`, set by server.js beside the row that mounts the route) and the panel's own port, so a
    // panel without the route writes nothing and a panel on a port other than 7331 names its real one.
    const turnHandleText = where && opts.anchorCwd !== false
      ? this.turnBrief?.(opts) ?? turnHandleBrief({ mounted: this.turnReadPath, port: this.config && this.config.port })
      : "";
    // …and the reader's own LANDING RULES for the project this run belongs to (lib/project-landing-rules.js). One
    // optional `landingRules` text on the project's config.json entry becomes one paragraph in every brief that
    // project's trees are handed, so a SEFL turnover reads differently from a GitHub PR land. Bare
    // (`projectRulesBrief` returns "") for a project that carries none, and for a turn with no directory at all (the
    // assistant), so those requests are byte-for-byte what they were. `runProject` was resolved above, beside the
    // paragraph that needs the project's main branch.
    const projectRules = where && opts.anchorCwd !== false ? projectRulesBrief(runProject) : "";
    // …and the reader's CHECKLIST for the same project (lib/project-rules.js `projectRulesBlock`): the short rules
    // the board's rules bar writes, numbered one-liners under their own heading, bounded both ways because they ride
    // every brief in the project. Absent for a project that carries none - no heading, no placeholder - so a brief
    // for a repository whose reader never wrote a rule is unchanged to the byte. It sits AFTER the landing rules
    // paragraph, and says in its own sentence that it is subordinate to them and to the reader's standing rules.
    const projectChecklist = where && opts.anchorCwd !== false ? projectRulesBlock(runProject) : "";
    // …and the project's OWN GATE, from the same record (lib/project-gate.js). It rides beside TESTING rather than
    // replacing it: TESTING teaches the focused routine, and this says which commands THIS project calls its gate,
    // or that it records none. Bare for a project that never recorded one, so every other run's input stays
    // byte-identical to what it sent before this existed.
    const projectGateText = where && opts.anchorCwd !== false ? gateBrief(runProject) : "";
    // The landing line, the project's own landing rules and its checklist are one lead block, in that order: the
    // general sentence first, then the rules that may narrow or replace it, then the board's checklist under them.
    // `lead` is `kindLine` when the project carries neither, so no other run's brief changes by a byte.
    const lead = [kindLine, projectRules, projectChecklist].filter(Boolean).join("\n\n");
    // The reuse policy's own paragraph. Case 1 (a DISRUPTION re-issue into the same tree) is built here from the
    // run the runs API called dead, because the row makes it a condition of allowing the cut at all; case 2 (the
    // reviewer's per-round branch and its anchor) is handed by the cut that recognised the pair. Both keep the
    // wording lib/reuse-policy.js writes, so no caller can paraphrase the rule the reader settled.
    const policyText = [reissue?.brief, dirtyResume?.brief, String(opts.policyBrief || "").trim()].filter(Boolean).join("\n\n");
    // The attachment block a caller has already VERIFIED and wants the run to read — the browser's own
    // convention, built by lib/attachments.js. It rides here rather than in `prompt` for two reasons:
    // `prompt` is what the card shows, what the description is derived from and what the worktree's
    // branch is named after, and a path list is none of those; and it is appended AFTER the brief, the
    // way the page appends it to a message. Empty by default, so a turn that carried nothing produces
    // the same request it produced before this option existed, byte for byte.
    const attachText = typeof opts.attachmentBlock === "string" ? opts.attachmentBlock : "";
    const anchored = where && opts.anchorCwd !== false
      ? `${lead}${lead ? "\n\n" : ""}${turnoverBaseText ? `${turnoverBaseText}\n\n` : ""}${policyText ? `${policyText}\n\n` : ""}${prompt}${attachText}\n\nWork in ${where} - run \`cd "${where}"\` before your first terminal command, and use absolute paths under it for file tools; the agent host may have started you in a different directory. Use a plain hyphen, never an em dash or an en dash, in prose, code, comments, commit messages and PR text; the long dashes break code and formatting. Use \`clarify\` when a genuine direction decision is needed, never as a progress report; the question is one complete sentence naming the report and the decision wanted, so when the reader asked for a report it carries that report's .html path and offers two to four numbered next directions as the choices, which is the pattern the reader wants for open-ended research and investigation work.${scratchText ? `\n${scratchText}` : ""}${turnHandleText ? `\n\n${turnHandleText}` : ""}${todoText ? `\n\n${todoText}` : ""}${releaseText ? `\n\n${releaseText}` : ""}${deliverText ? `\n\n${deliverText}` : ""}${linksText ? `\n\n${linksText}` : ""}${reportText ? `\n\n${reportText}` : ""}${collisionText ? `\n\n${collisionText}` : ""}${terminalText ? `\n\n${terminalText}` : ""}${gitText ? `\n\n${gitText}` : ""}${agentsText ? `\n\n${agentsText}` : ""}${stateBackupText ? `\n\n${stateBackupText}` : ""}${worktreeText ? `\n\n${worktreeText}` : ""}${pageText ? `\n\n${pageText}` : ""}${containerText ? `\n\n${containerText}` : ""}`
      : prompt + attachText;
    // The testing paragraph, then the project's recorded gate, ride AFTER the brief, like the TODO, RELEASE and
    // DELIVER blocks. Each is appended in its own step rather than inside the template above so the brief's existing
    // text is not rewritten for one more paragraph: a run whose tree and project carry neither sends byte-identical
    // input to what it sent before this existed.
    const input = [anchored, testText, projectGateText].filter(Boolean).join("\n\n");
    // Context the panel supplies on the turn's behalf rides in the input, ahead of the prompt: the card must
    // show what the reader (or the sentry) said, not a copy of the scratchpad. For the assistant's own turn this is
    // the QUEUE DIGEST only (lib/assistant.js `turnBriefing`); its standing briefing goes on `instructions` below.
    const pre = opts.preamble ? `${String(opts.preamble).trim()}\n\n---\n\n` : "";
    // The STANDING briefing, sent as system text. `instructions` is the run's ephemeral system prompt on POST
    // /v1/runs: the gateway prepends it to the model's system prompt for every call of the run and never writes it
    // into the session's transcript. A panel turn that appended this text instead paid for it twice - once as the
    // new user message and again on every later call that re-read the thread, and once more per compaction - which
    // is why it is not in `pre`. Empty for every caller that has no standing text (a worker's run), so this changes
    // nothing about those requests.
    const system = typeof opts.system === "string" ? opts.system.trim() : "";
    // A run on a gateway build that cannot deliver a clarify question is told so in its own input —
    // the one channel a run definitely reads. The hint appears only after a refusal has actually been
    // observed (lib/clarify.js), so a build that works is never lectured and an unknown build keeps
    // the old behaviour. This covers the board assistant's own turn and every worker the panel starts:
    // both post through this one body.
    //
    // The route is proved FIRST, and that is what makes the sentence conditional rather than a race:
    // without it a build that works hears nothing (nobody has asked yet) and a build that does not
    // only learns from a failed call. One request per gateway build, memoised in `proveClarifyRoute`.
    await clarifyProbe;
    const clarifyHint = this.clarify?.instruction?.() || "";
    // `session_id` is the SESSION, never the thread: a repair whose thread's session was lost posts to the new one,
    // and a normal turn posts to the same id it always did.
    const body = { input: pre + input + (clarifyHint ? `\n\n${clarifyHint}` : ""), session_id: sessionId, cwd };
    // The standing briefing as system text, on the one field the gateway applies as the ephemeral system prompt. Set
    // explicitly only when there is text, so a run with no standing briefing sends the same body it always sent.
    if (system) body.instructions = system;
    if (opts.model) body.model = String(opts.model);
    if (modelOptions) body.model_options = modelOptions;
    if (opts.maxTurns) body.max_turns = Number(opts.maxTurns);
    if (opts.budget) body.run_budget = Number(opts.budget);
    // The request as the gateway received it, kept ON the card (memory only, never persisted) for the one thing
    // that needs it again: a session the gateway fenced after this POST got admitted and never claimed. The sweep
    // re-posts exactly this body under a new session id, so the turn that never started is not written off. A card
    // restored from the store has no body, and falls back to the write-off.
    j.requestBody = body;

    // A line the spawner wants on the card, ahead of the request: a SPAWN IN name that had to be resolved to a
    // real tree is what this exists for, and the card is where the reader judges where that run went.
    if (reissue) {
      // The reader sees the one thing that made this cut legal, not only the worker: which run ended and how.
      this.push(j, {
        kind: "dim",
        text: `⇢ reuse on a disruption: the previous run in this tree (${reissue.prior.job}${reissue.prior.thread ? ` on thread ${reissue.prior.thread}` : ""}) is ${reissue.prior.status || "dead"} per the runs API - the new agent is briefed to read that work before it overwrites anything`,
      });
    }
    if (dirtyResume) {
      // The other way a dirty tree is reused (queue row 989): files in it and no live run, whether or not the branch
      // also carries commits. The worker is briefed; the reader sees that the cut went into a dirty tree on purpose
      // and which files the new agent was told to read.
      const listed = dirtyFileNames(dirtyResume.files);
      const named = listed.names ? ` (${listed.names}${listed.rest > 0 ? `, and ${listed.rest} more` : ""})` : "";
      this.push(j, {
        kind: "dim",
        text: `⇢ warned and resumed: ${dirtyResume.tree} has ${dirtyResume.dirty} uncommitted file${dirtyResume.dirty === 1 ? "" : "s"}${named}${dirtyResume.ahead > 0 ? ` and ${dirtyResume.ahead} unlanded commit${dirtyResume.ahead === 1 ? "" : "s"}` : " and no commit of its own"}, and no live run stands there - the new agent is briefed to read that work before it overwrites anything`,
      });
    }
    if (opts.note) this.push(j, { kind: "dim", text: String(opts.note) });
    // …and the same channel for whatever else the spawner had to decide about this run before it started. An
    // attachment the SPAWN could not inherit belongs there too: the child's input says it to the worker, and the
    // card says it to the reader, so a path that was refused is never a silence.
    for (const line of Array.isArray(opts.notes) ? opts.notes : []) {
      if (String(line || "").trim()) this.push(j, { kind: "dim", text: String(line) });
    }
    // The reader is told BEFORE the request goes out: a turn that answers in a different session from the one the
    // card started is a fact about this card, not something to discover from the transcript later.
    if (j.sessionReplaced) {
      this.push(j, {
        kind: "dim",
        text:
          `⇢ session replaced — the gateway lost ${priorSession} (${lost.why}), so this turn starts a NEW session ` +
          `${sessionId} in the same tree instead of continuing it${lost.runId ? `; run ${lost.runId} is left where it is` : ""}`,
      });
    }
    this.push(j, { kind: "cmd", text: `POST ${this.doorFor(j).url}/v1/runs · session ${sessionId} · cwd ${cwd}` });
    // This is setup information, not a restart notice. Keep it on the first turn only; the actual
    // safeguard remains in every run's input, including replies and revived sessions.
    if (anchored !== prompt && !opts.reply && siblings.length === 0) {
      this.push(j, {
        kind: "dim",
        text: `⇢ workspace ${where} — included in the prompt as a tool-directory safeguard`,
      });
    }
    if (system) this.push(j, { kind: "dim", text: "⇢ standing briefing sent as system text; the queue digest rides with this turn" });
    else if (pre) this.push(j, { kind: "dim", text: "⇢ assistant context attached — scratchpad, watches and the board digest ride with this turn" });
    this.onLog(`run ${j.id}: session ${thread} cwd ${cwd}`);

    // The POST and its 429 hold are lib/jobs/post-run.js (row 644): the phase moves, create() stays the
    // composition root and hands it the six locals it cannot compute for itself. The gateway's backpressure
    // policy (retry the SAME request, hold the turn as `waiting`, never a second run) lives there with it.
    // THE HOLD IS ON DISK BEFORE THE REQUEST LEAVES (queue row 1808). A gateway that admits this POST is executing
    // the run whether or not this panel ever reads the answer, so the tree must read held from this line onward. The
    // entry is keyed by the job id and replaced by the run's own entry when the answer names it.
    this.notePostHold(j, { sessionId, cwd });
    try {
      const out = await this.postRun(j, body, { sessionId, cwd, continuing, thread });
      // NO RUN ID IS THE PROOF THAT NOTHING IS EXECUTING: whatever the POST answered (a failed card, a hold the reader
      // cancelled, a gateway that never took it), no run exists to hold this tree. The ack path released this entry
      // itself; every other exit lands here.
      if (!j.runId) this.releasePostHold(j.id, "the POST produced no run id, so no run was started");
      return out;
    } catch (e) {
      this.releasePostHold(j.id, "the POST threw, so no run was started by this panel");
      // A POST THAT THREW MADE NO JOB, AND THE TREE THE CUT MADE MUST NOT OUTLIVE IT (queue row 1799). The error
      // carries what this start already cut, so the SPAWN door above removes it in the same breath and says so in its
      // refusal. The throw itself is unchanged: a caller's own refusal wording (a policy refusal, a provider failure)
      // is what the author reads, and a summary here would claim a record the call did not make.
      if (e && typeof e === "object" && !e.cutTree && j.worktreePath && opts.existing !== true) {
        e.cutTree = String(j.worktreePath);
        e.cutBranch = String(j.branch || "").trim() || null;
      }
      throw e;
    }
  }

  // A run the gateway ACCEPTED: stamp the id, start the clocks and subscribe. Shared by `create()` and by the
  // session replacement the sweep makes (`replaceLostSession`), so a turn that had to move to a new session is
  // watched exactly as a fresh one is — same wall-clock cap, same poller, same stream, same stats strip.
  async armAcceptedRun(j, accepted, { sessionId, cwd, continuing = true } = {}) {
    j.runId = accepted.run_id || null;
    // A new run gets a new chance at its stream: a card whose previous run's transport the gateway had freed says
    // so once per run, not once per card, and a card that was polled for its previous run draws a stream again if
    // this one has one (queue row 1022).
    j.streamGone = false;
    j.streamMode = null;
    // Which gateway PROCESS took this run. A run lives in one process's memory, so this stamp is the only way a
    // later boot can tell "the gateway still has this" from "this belongs to a gateway that is gone" without
    // guessing from clocks (see `stopStaleRuns`).
    if (j.runId) {
      const identity = gatewayIdentity();
      j.gatewayPid = identity?.pid ?? null;
      j.gatewayStart = identity?.startTime ?? null;
    }
    if (!j.runId) {
      j.status = "failed";
      j.error = "gateway accepted the request but returned no run_id";
      j.endedAt = new Date().toISOString();
      this.finalise(j);
      this.emit(j);
      return false;
    }
    j.status = "running";
    // THE RUN IS ON DISK BEFORE THE CARD IS (queue row 1265). The job store's snapshot is debounced and capped; this
    // write is neither, and it is synchronous on purpose - a process killed in the next millisecond must still leave
    // a record that this tree has a run in it. From here the tree is held by the ledger even if the card is lost.
    this.noteRunHold(j);
    // The answer named the run, which is the record a tree refusal wants: the write-ahead entry has done its job.
    this.releasePostHold(j.id, "the gateway accepted the run, so the ledger holds it by run id");
    const sessionWord = !continuing ? "session" : j.sessionReplaced ? "NEW session (the last one was lost)" : "continuing session";
    this.push(j, { kind: "init", text: `run ${j.runId} · ${sessionWord} ${sessionId} · turn ${j.turn} · cwd ${cwd}` });
    // The strip reads the session's counters, which are cumulative — so remember where they stood when
    // this turn began. Everything after that point belongs to the turn being watched.
    j.baseOutput = this.sessionOutput(sessionId);
    j.statsTimer = setInterval(() => this.refreshStats(j), 4_000);
    this.refreshStats(j);
    this.emit(j);

    // Hard wall-clock cap, same contract as before: a runaway agent does not outlive its budget by
    // much. Stopping is cooperative, so the run settles through its own terminal event.
    j.timer = setTimeout(() => {
      if (j.status === "running") {
        j.error = `killed: exceeded ${this.maxRuntimeSeconds}s panel cap`;
        // The panel ending the run is a fact only the panel has: the gateway will report it cancelled, and a
        // cancellation without a reason reads as "someone stopped it", not as "it ran away".
        this.terminate(j, "cap", { seconds: this.maxRuntimeSeconds });
        void this.stop(j.id);
      }
    }, this.maxRuntimeSeconds * 1000);

    // Subscribe - unless this gateway says it has no event stream to subscribe to. `run_events_sse` is
    // the capability the stream needs; without it the poll below is the ONLY path, and the card says
    // which one it is on instead of reading a quiet stream as a stalled model.
    if (this.transport.capabilities === null) await this.probe();
    const pollOnly = this.transport.capabilities?.events === false;
    // Backstop for a silently dead stream: the status endpoint is the truth. A poll-only card has
    // no line stream at all, so its backstop is the thing that delivers thinking and must be short.
    j.poller = setInterval(() => void this.poll(j), pollOnly ? POLL_ONLY_MS : POLL_BACKSTOP_MS);
    if (pollOnly) {
      j.streamMode = "poll";
      this.push(j, { kind: "dim", text: `this gateway does not advertise run_events_sse - this card is polled every ${POLL_ONLY_MS / 1000}s instead of streamed` });
      this.emit(j);
      return true;
    }
    // The body is where the reader is looking, and the stream has nothing to put in it yet: say the wait there, before
    // subscribing, so a run that sends nothing for a minute is drawn as a GATEWAY that has sent nothing rather than as
    // an empty console. A poll-only card is left alone: it already has its own line and a head badge that says "polled".
    this.pushGatewayWait(j);
    void this.follow(j);
    return true;
  }

  // ---- a turn's stream, reset at line 0 ------------------------------------------------------------------
  // The lines this panel recorded FROM THE RUN'S OWN STREAM, not the notes it wrote itself: `src: "run"` is stamped
  // where linesForEvent is pushed, so a re-subscribe can tell what it is about to be handed again from what only the
  // panel ever said (the POST line, the briefing note, a result line, the wait row).
  runLines(j) {
    return (Array.isArray(j?.lines) ? j.lines : []).filter((l) => l && l.src === "run");
  }

  // A TURN'S STREAM STARTS AGAIN AT LINE 0, so the record lets go of what this run had already delivered before it
  // takes the replay. Without this a re-subscribe with no resume cursor (a card restored from the store, a run the
  // panel attached to late) re-delivered the run from its FIRST event and every delta and tool call was appended
  // under the transcript the reader already had - a second copy of the whole turn in the record, and two in the
  // console.
  //
  // The panel's own lines are KEPT: they are the panel's account of the turn (what it posted, what it measured, how
  // the run ended), and the gateway never had them. What the replay re-delivers refills `src: "run"`.
  //
  // The frame says `restart: true`, which is the page's half of the same act (public/board/job-line.js
  // resetJobStream / clear of that turn's console), so the reader sees one copy and not a hidden second one.
  resetRunStream(j, { why = "" } = {}) {
    if (!j) return 0;
    // Re-assigning the lines moves `lastLine` with them: the store has changed, counter and all.
    this.revision += 1;
    const lines = Array.isArray(j.lines) ? j.lines : (j.lines = []);
    const kept = lines.filter((l) => !l || l.src !== "run");
    const dropped = lines.length - kept.length;
    j.lines = kept;
    j.curText = null;
    j.textSent = null;
    const at = new Date().toISOString();
    j.streamReset = { at, why, dropped, kept: kept.length };
    this.onEvent({ type: "jobline", id: j.id, restart: true, at: Date.now(), dropped, kept: kept.length });
    this.schedulePersist();
    this.onLog(`run ${j.id}: the stream restarts at line 0 (${why}) - ${dropped} streamed line(s) reset, ${kept.length} panel line(s) kept`);
    return dropped;
  }
  // ---- end a turn's stream, reset at line 0 --------------------------------------------------------------

  // Subscribe to the run's event stream, and STAY subscribed. A dropped connection is not a lost run, and
  // it is not the end of the transcript either: the gateway keeps each run's events in a ring and replays
  // from any seq, so a reconnect asks for the one after the last this panel printed (`Last-Event-ID`).
  // Without that, one dropped socket reprinted 186 deltas and every tool call under the answer. The loop
  // closes when the run settles - `settle` aborts `j.ctrl` - and `poll` stays the backstop: the status
  // endpoint is the truth about whether there is anything left to hear.
  async follow(j) {
    // One subscriber per run. `sweepOrphanedRuns` and `reattachRestored` both put a lost card back on
    // its stream; without this guard the second call would run a second loop over the same run and every
    // event would be printed twice.
    if (j.following) return;
    j.following = true;
    const ctrl = new AbortController();
    j.ctrl = ctrl;
    // Whether this panel currently holds the run's event stream. A gateway restart drops it, and the
    // sweep in `sweepOrphanedRuns` reads this before deciding a run is alive or lost.
    j.streamOpen = true;
    let backoff = STREAM_RETRY_MS;
    // A settle aborts `ctrl` to close this loop. Waiting out the backoff after that means a run nobody is listening
    // to any more still holds the process for up to STREAM_RETRY_MAX_MS, which is how a test that left one live card
    // kept its whole process open minutes after the last test finished. The wait ends on the abort, in the same tick.
    const waitUnlessAborted = (ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(done, ms);
        function done() {
          clearTimeout(timer);
          ctrl.signal.removeEventListener("abort", done);
          resolve();
        }
        if (ctrl.signal.aborted) return done();
        ctrl.signal.addEventListener("abort", done, { once: true });
      });
    // A SUBSCRIBE WITH NO RESUME CURSOR READS THE RUN FROM ITS FIRST EVENT. That is right for a run this panel has
    // just posted and has nothing from yet; over a transcript it already holds, it is a replay, and a replay appended
    // under the record is the second copy this row is about. So the record's stream lines are reset first and the page
    // is told (`restart: true`), and what comes back is the only copy.
    if (!Number.isInteger(j.lastSeq) && this.runLines(j).length) {
      this.resetRunStream(j, {
        why: "this card re-subscribed the run with no resume cursor, so the gateway re-delivers it from its first event",
      });
    }
    try {
      while (isLiveJobStatus(j.status) && !ctrl.signal.aborted) {
        const attempt = await this.streamOnce(j, ctrl);
        if (!isLiveJobStatus(j.status) || ctrl.signal.aborted) break;
        // THE STREAM ENDED WITHOUT A TERMINAL EVENT, and that is not a verdict (queue row KEY-741984). All three
        // ways it happens are answered the same way - a clean close, a fetch that was rejected, and an events
        // route that answers 404 because the run's transport died with the process: the status endpoint is the
        // truth, and it is asked again a few times before anything is written off, because a gateway being
        // replaced refuses for a moment and then answers with the run still in hand. A drained budget settles the
        // card in the vocabulary this panel already has; a single miss never does.
        const verdict = await this.confirmRunStatus(j, {
          why: attempt.status === 404 ? "the run's events route answered 404" : "the run's event stream ended",
        });
        if (!isLiveJobStatus(j.status) || ctrl.signal.aborted) break;
        // `settleOnRunStatus` writes what the answer earned (a run's own ending, a gone run, a prefix hold, the
        // third state) and says whether the card has left the live statuses. A run the gateway still HAS leaves it
        // false.
        if (await this.settleOnRunStatus(j, verdict, { why: attempt.status === 404 ? "the run's events route answered 404" : "the run's event stream ended" })) break;
        // THE GATEWAY HAS NO EVENTS FOR THIS RUN ANY MORE (queue row 1022). A run whose transport the gateway has
        // freed answers 404 on `/events` while its status still reads running, and retrying that route can never
        // succeed: the transport is created at admission and never re-created. Retrying it also left `streamOpen`
        // true for the rest of the run, so the board drew a stream it did not hold and the reaper measured silence
        // from the run's last event. Fall back to the status poll, once, and say so on the card.
        if (attempt.status === 404) {
          this.noteStreamGone(j);
          break;
        }
        // The run is still the gateway's. Subscribe again, after a backoff that resets when this attempt delivered.
        if (attempt.heard > 0) backoff = STREAM_RETRY_MS;
        await waitUnlessAborted(backoff);
        backoff = Math.min(backoff * 2, STREAM_RETRY_MAX_MS);
      }
    } finally {
      j.following = false;
      j.streamOpen = false;
    }
  }

  // The run's event route answered 404 for a run the panel still holds live: the gateway freed the run's transport
  // (its sweep drops one five minutes in with no subscriber attached), so there is no stream to hold and no seq to
  // resume. The status endpoint is the only line left to this run, so the card is polled at the poll-only interval
  // and says why, once. The card must never keep drawing "stream open" for this - that read is what let a reaper
  // judge a working run by the panel's own silence (queue row 1022).
  noteStreamGone(j) {
    j.streamOpen = false;
    j.streamMode = "poll";
    if (j.poller) clearInterval(j.poller);
    j.poller = setInterval(() => void this.poll(j), POLL_ONLY_MS);
    if (j.streamGone) return;
    j.streamGone = true;
    this.push(j, {
      kind: "dim",
      text: `the gateway has no event stream for run ${j.runId} any more (events answered 404) - this card is polled every ${POLL_ONLY_MS / 1000}s instead, and the run's own status still decides how it ends`,
    });
    this.emit(j);
    this.onLog(`run ${j.id}: the gateway answered 404 for the run's events - this card is polled now, and the reaper will ask the run's status before it acts`);
  }

  // One connection to a run's events. Returns how many frames it read and the answer the route gave, which is how
  // `follow` tells a stream that delivered and then ended from one that never came up at all - and, when the route
  // answers 404, from one the GATEWAY has no transport for any more (queue row 1022).
  async streamOnce(j, runCtrl) {
    const ctrl = new AbortController();
    const halt = () => ctrl.abort();
    runCtrl.signal.addEventListener("abort", halt, { once: true });
    let heard = 0;
    let status = null;
    try {
      // THE SAME DOOR THE RUN WAS ACCEPTED ON (queue row 1027): the stream of a run posted at `/p/<name>` is served
      // there, and asking the listener base for it is a 404 that reads like a dropped run.
      const headers = { Accept: "text/event-stream", ...(this.doorFor(j).key ? { Authorization: `Bearer ${this.doorFor(j).key}` } : {}) };
      // Resume, do not replay: the seq of the last event this panel consumed, `-1`-safe.
      if (Number.isInteger(j.lastSeq) && j.lastSeq >= 0) headers["Last-Event-ID"] = String(j.lastSeq);
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/events`, { headers, signal: ctrl.signal });
      status = res.status;
      if (!res.ok || !res.body) throw new Error(`events HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        // SSE frames are separated by a blank line; each frame carries `id:` and `data:` lines.
        let cut;
        while ((cut = buf.indexOf("\n\n")) !== -1) {
          const frame = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const evt = frameEvent(frame);
          if (!evt) continue;
          heard += 1;
          // consume() advances `j.lastSeq`, so a drop mid-frame resumes at the event it printed.
          this.consume(j, evt);
        }
      }
    } catch (e) {
      if (!runCtrl.signal.aborted) this.onLog(`run ${j.id}: event stream ended (${String((e && e.message) || e)})`);
    } finally {
      runCtrl.signal.removeEventListener("abort", halt);
    }
    return { heard, status };
  }

  // A tool call in flight: what the card's pulse names while the model is inside one. Keyed by the call id when
  // the gateway sends one (a parallel batch can have two of the same tool out), else by the newest call of that
  // name; `tool.completed` is the one that ends it.
  noteToolStart(j, evt) {
    // A CALL IS THE END OF A GAP (queue row 1256): the interval from the last tool RESULT to this call is the model's
    // own turn between calls, and it is recorded before anything else here so the card's own bookkeeping cannot
    // swallow it.
    noteToolCall(j, Date.now());
    j.streaming = false;
    if (!Array.isArray(j.inflight)) j.inflight = [];
    // The call's own one-line preview is kept with the start so the completion can write a record that names the
    // COMMAND and its duration, not just the tool. Without it a slow terminal call is a number with no subject.
    const call = typeof evt.preview === "string" ? evt.preview.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    j.inflight.push({ tool: String(evt.tool || "tool"), at: Date.now(), id: evt.tool_call_id || null, call });
    // A push under way. It counts as evidence only when it COMPLETES without an error (noteToolDone), because a push
    // that failed is a different defect and must not silence the landing box.
    if (!j.pushedAt && isPushCall(call)) {
      j.pushTried = { call, tool: String(evt.tool || "tool"), at: new Date().toISOString(), id: evt.tool_call_id || null };
    }
    // A stream that misses a completion must not grow this without bound: the pulse names the newest.
    if (j.inflight.length > 8) j.inflight.splice(0, j.inflight.length - 8);
  }

  // The gateway's `hermes.status` frame (kind + text): what the run says about itself between events. Compaction is
  // the one that matters - it runs before the turn's first model call, so without this the card reads "no events
  // yet" for a minute while the summary call is in flight. Kept as the LAST status, not a transcript line: the
  // console line is drawn by linesForEvent, this is the pulse's copy.
  noteStatus(j, evt) {
    const text = String(evt.text || evt.kind || "").replace(/\s+/g, " ").trim();
    if (!text) return;
    j.lastStatus = { text: text.slice(0, 240), kind: String(evt.kind || ""), at: Date.now() };
  }

  noteToolDone(j, evt) {
    // A RESULT OPENS A GAP (queue row 1256): the next `tool.started` closes it, and the job record serves the median
    // and the p95 of those gaps. Set before the bookkeeping below, because a completion this panel cannot match to a
    // start is still a result the model has just read.
    noteToolResult(j, Date.now());
    const list = Array.isArray(j.inflight) ? j.inflight : [];
    const id = evt.tool_call_id || null;
    const name = String(evt.tool || "");
    let at = id ? list.findIndex((t) => t.id && t.id === id) : -1;
    if (at < 0) for (let i = list.length - 1; i >= 0; i--) if (list[i].tool === name) { at = i; break; }
    const entry = at >= 0 ? list[at] : null;
    if (at >= 0) list.splice(at, 1);
    // The landing box's one positive fact: a push that COMPLETED without an error. A failed push stays a landing that
    // has not pushed, which is the truth the box is judging; the console carries the failure itself.
    if (
      j.pushTried &&
      isPushCall(j.pushTried.call) &&
      (!j.pushTried.id || !id || j.pushTried.id === id) &&
      (!j.pushTried.tool || !name || j.pushTried.tool === name)
    ) {
      if (!evt.error) j.pushedAt = j.pushTried.at;
      j.pushTried = null;
    }
    // The run record's per-call duration. The gateway's `duration` is seconds and is the tool's own measured time;
    // a completion that arrives without a start (a resumed stream) still records that number. The wall-clock delta
    // is only the fallback for a gateway that sends no duration, so a slow call is findable either way.
    const seconds = evt.duration === null || evt.duration === undefined || evt.duration === "" ? NaN : Number(evt.duration);
    const explicitMs = evt.duration_ms === null || evt.duration_ms === undefined || evt.duration_ms === "" ? NaN : Number(evt.duration_ms);
    const ms = Number.isFinite(seconds) && seconds >= 0
      ? Math.round(seconds * 1000)
      : Number.isFinite(explicitMs) && explicitMs >= 0
        ? Math.round(explicitMs)
        : entry
          ? Math.max(0, Date.now() - entry.at)
          : null;
    if (ms !== null) {
      if (!Array.isArray(j.toolTimings)) j.toolTimings = [];
      j.toolTimings.push({
        tool: name || entry?.tool || "tool",
        ms,
        call: entry?.call || "",
        at: new Date().toISOString(),
        error: Boolean(evt.error),
        id: id || entry?.id || null,
      });
      // THE TURN'S TOOL CALLS, COUNTED RATHER THAN MEASURED (queue row 1121). `toolTimings` above is trimmed to
      // TOOL_TIMING_CAP, so on a turn past 200 calls its length stops rising and would read as an exact 200. This
      // counter never falls for the life of the turn, so the turn head can say "214 calls" where the list alone can
      // only offer a floor. Incremented HERE, at the one push site, so the two cannot disagree about what a call is.
      // A card rebuilt from the gateway's own event list counts through `countToolCall` instead (queue row 1636).
      this.countToolCall(j, evt);
      if (j.toolTimings.length > TOOL_TIMING_CAP) j.toolTimings.splice(0, j.toolTimings.length - TOOL_TIMING_CAP);
      // The console line is emitted by the caller; this is the record the next investigation reads.
      this.schedulePersist();
    }
  }

  // THE TURN'S TOOL CALLS, COUNTED FROM THE RUN'S OWN EVENT LIST (queue row 1636).
  //
  // MEASURED: the card's count read 161 before the 3.72.1 to 3.72.4 bounce and 136 after it, then stayed at 136 across
  // two samples 75 s apart. The store only carries the last write it took, so a bounce falls back to a snapshot of the
  // counter, and the counter then stands still for as long as the panel cannot hear the run: a number that goes
  // BACKWARDS and then freezes is the defect this replaces, and a manager reading it has no way to tell the two.
  //
  // A re-attached card therefore asks the gateway for the run's WHOLE event list (`reattachRestored` clears `lastSeq`,
  // so the subscribe carries no resume cursor and the gateway replays from its first retained event) and rebuilds the
  // count from it, with the one rule a reader can rely on: it never falls. Two windows, because the gateway keeps the
  // last 1000 events and the run's first calls may be gone by the time the panel asks:
  //
  //   a complete list   every call the run made is in the replay, so the count is the run's own total
  //                     (`replayCount + newCount`) and the card can say where it came from;
  //   a truncated list  the old calls are gone, so the stored count is the only record of them: the count is that
  //                     figure plus the calls the panel had NOT yet counted (`newCount`), and the card says the
  //                     figure is a floor (`countFrom.truncated`).
  //
  // `priorSeq` is the cursor the store was on, and it is what separates the two kinds of event inside one replay: an
  // event at or below it was already inside the stored count, and one after it is a call nobody had counted yet.
  countToolCall(j, evt) {
    const had = Number.isInteger(j.toolCallCount) ? j.toolCallCount : 0;
    const rebuild = j.countFrom && j.countFrom.source === "gateway-events" ? j.countFrom : null;
    if (!rebuild) {
      j.toolCallCount = had + 1;
      return j.toolCallCount;
    }
    const seq = Number.isInteger(evt?.seq) ? evt.seq : null;
    if (seq !== null && Number.isInteger(rebuild.priorSeq) && seq <= rebuild.priorSeq) rebuild.replayCount += 1;
    else rebuild.newCount += 1;
    const total = rebuild.truncated ? rebuild.priorCount + rebuild.newCount : rebuild.replayCount + rebuild.newCount;
    j.toolCallCount = Math.max(had, Number(rebuild.priorCount) || 0, total);
    return j.toolCallCount;
  }

  // The gateway relays each delegated child's lifecycle onto the parent's own stream: `subagent.start` when a
  // child is kicked off, `subagent.complete` with its status and duration. Nothing else about a child arrives -
  // its tools run on its own session - but that is enough to say how many are out and whether they still are.
  trackSubagent(j, evt) {
    const ids = [evt.subagent_id, evt.child_session_id, evt.delegation_id].filter(Boolean).map(String);
    const index = Number.isFinite(Number(evt.task_index)) ? Number(evt.task_index) : null;
    const running = evt.event === "subagent.start";
    if (!j.subagents) j.subagents = [];
    // A start and its complete can carry different identity fields (the child's session id is only known once
    // it exists), so match on any id, or on the task index while that entry is still open.
    let entry = j.subagents.find(
      (s) => ids.some((id) => s.ids.includes(id)) || (index !== null && s.index === index && s.running),
    );
    if (!entry) {
      entry = { ids: [], sessionId: null, index, goal: "", running, status: "running", at: Date.now(), duration: null };
      j.subagents.push(entry);
    }
    entry.ids = [...new Set([...entry.ids, ...ids])];
    // The child's session is what its console can be read by; the other ids are not session names.
    if (evt.child_session_id) entry.sessionId = String(evt.child_session_id);
    if (entry.index === null && index !== null) entry.index = index;
    entry.goal = String(evt.goal || evt.preview || entry.goal || "").replace(/\s+/g, " ").trim().slice(0, 200);
    entry.running = running;
    entry.status = running ? "running" : String(evt.status || "done");
    entry.at = Date.now();
    if (!running) entry.duration = Number(evt.duration_seconds) || entry.duration || null;
    this.emit(j);
  }

  // Which of this turn's results for that tool this one is — the row a fold note names, and the row
  // lib/tool-results.js indexes by (`LIMIT 1 OFFSET row`, over the turn's whole clock window).
  //
  // It has to be counted HERE, at the event, because nothing downstream can recover it: the store indexes a
  // tool's results over the whole turn while the console's lines are a trimmed window of it — `MAX_LINES` is
  // 600 in memory, the streamed summary carries the last 60 (`TAIL`) and `/api/jobs` the last 120 — so the note
  // on a result that arrived 20 results in sat in a burst whose cursor said 0 and the click read a different
  // result back. Kept on the job (and persisted) so a turn whose lines were trimmed, and a turn revived after
  // a restart, still counts from its first result.
  withResultRow(j, evt) {
    if (!evt || evt.event !== "tool.completed") return evt;
    const tool = String(evt.tool || "");
    if (!tool) return evt;
    j.resultRows = j.resultRows || {};
    const rowAt = Number.isInteger(j.resultRows[tool]) ? j.resultRows[tool] : 0;
    j.resultRows[tool] = rowAt + 1;
    return { ...evt, rowAt };
  }

  consume(j, evt) {
    // AN EVENT THIS PANEL HAS ALREADY TAKEN IS NOT A SECOND LINE. The gateway keeps a run's events in a ring and
    // replays from any seq; a reconnect asks for the one after this panel's cursor (`Last-Event-ID`), and a gateway
    // that ignores it - or re-delivers an overlap - used to run every delta and every tool call through push() again,
    // printing a second copy of the turn. The seq IS the run's event id, so one at or below the cursor has already
    // been printed: it is counted and dropped, never re-recorded.
    if (evt.event !== "replay.truncated" && Number.isInteger(evt.seq) && Number.isInteger(j.lastSeq) && evt.seq <= j.lastSeq) {
      j.replayedEvents = (j.replayedEvents || 0) + 1;
      return;
    }
    // The first event off this run's stream is what ends the wait line drawn at subscribe; the count is taken before
    // it moves, and it is the panel's own count, so "the gateway sent nothing" is a fact this panel measured.
    const first = !j.eventCount;
    // When this run last said anything. The restart sweep uses it to tell a quiet run from one whose
    // stream this panel no longer holds; the card's pulse counts its age from here.
    j.lastEventAt = Date.now();
    // WHAT THE RUN SAID, AND WHEN IT SAID IT (queue row 1636). `lastEventAt` above is when this panel HEARD the event -
    // the arrival, which a replay moves to now - so it cannot answer "did the worker do anything". The gateway stamps
    // every event with its own instant, and that is the clock the worker's activity is dated by; a card rebuilt from a
    // replayed list then reads "the worker last spoke 40 minutes ago" instead of "the worker just spoke".
    j.lastEventName = String(evt.event || "") || j.lastEventName || null;
    j.workerAt = Math.max(Number(j.workerAt) || 0, eventStampMs(evt));
    // The panel is hearing the run again, so a reap the gateway's word stood down has nothing left to say
    // (queue row 1022). Cleared here rather than at the next reaper pass, so the card's chip clears at once.
    if (j.reapHeld) j.reapHeld = null;
    // How many events this panel has taken off the stream, and which one was the last. The count is what
    // tells the card "the gateway has sent nothing at all" apart from "it has gone quiet".
    j.eventCount = (j.eventCount || 0) + 1;
    if (first) this.noteFirstEvent(j);
    if (Number.isInteger(evt.seq)) j.lastSeq = evt.seq;
    // What the model is doing right now, in one word: text arriving (`streaming`), a tool in flight
    // (`inflight`), or neither. Drawn by the card's pulse from summary().live.
    if (evt.event === "tool.started") this.noteToolStart(j, evt);
    if (evt.event === "tool.completed") this.noteToolDone(j, evt);
    if (evt.event === "message.delta" || evt.event === "message.interim") j.streaming = true;
    // The gateway's own status frame (`hermes.status`): lifecycle text the agent raised about itself, and the
    // only thing a turn says while it compacts its context before its first model call. Kept for the pulse.
    if (evt.event === "hermes.status") this.noteStatus(j, evt);
    // A live reasoning CHUNK (gateway `reasoning.delta`): the CLI sees these as a stream of thought,
    // but the durable Runs path never put them on the wire, so the panel only ever saw reasoning
    // after the store poll. Accumulate the cumulative text into ONE growing 🧠 block and push a
    // non-persisted frame. It is never a console line (one per token would flood the transcript),
    // so it bypasses linesForEvent()/push() entirely and is coalesced like the answer's text.
    if (evt.event === "reasoning.delta") this.noteReasoningDelta(j, evt);
    // The gateway's ring no longer holds what this panel last saw (1000 events is easy to pass on a
    // chatty run). Say how much the console skipped and step the cursor past the gap, or every reconnect
    // asks for a seq nobody has and the same notice repeats forever.
    if (evt.event === "replay.truncated") {
      const oldest = Number(evt.oldest_retained_seq);
      const asked = Number(evt.requested_seq);
      if (Number.isFinite(oldest)) j.lastSeq = Math.max(Number.isInteger(j.lastSeq) ? j.lastSeq : -1, oldest - 1);
      // THE LIST IS A FLOOR, AND THE CARD SAYS SO (queue row 1636). A rebuilt count is exact only when the replay
      // begins at the run's first event; when the gateway's ring has already dropped the front of the list, the stored
      // figure is the only record of those calls and the count becomes `stored + what this replay adds`.
      if (j.countFrom && j.countFrom.source === "gateway-events") j.countFrom.truncated = true;
      this.push(j, {
        kind: "dim",
        text: `the gateway no longer holds every event after seq ${Number.isFinite(asked) ? asked : "?"} - its stream keeps the last 1000, so this console skipped forward to seq ${Number.isFinite(oldest) ? oldest : "?"}`,
      });
      return;
    }
      // A produced file names itself in two places: the call (`write_file · <path>`) and the result JSON
    // ({resolved_path, bytes_written}). The result is often empty on this gateway, so both are read -
    // before the console lines are built, since those drop the JSON down to its text.
    if (evt.event === "tool.started") this.noteArtifactCall(j, evt);
    if (evt.event === "tool.completed") this.noteArtifact(j, evt);
    if (evt.event === "subagent.start" || evt.event === "subagent.complete") this.trackSubagent(j, evt);
    for (const line of linesForEvent(this.withResultRow(j, evt))) this.push(j, { ...line, src: "run" });
    // A clarify call this build cannot deliver: the tool is in the schema and refuses at dispatch
    // ("Clarify tool is not available in this execution context"), which reads like a permission
    // problem and is a missing gateway feature — there is no route on the Runs API to answer the
    // prompt. Record it once, so the next turn is told to ask in prose instead of spending a call
    // that can only fail. See lib/clarify.js and docs/clarify-over-the-runs-api.md.
    if (this.clarify.observeEvent(evt) && this.clarify.unavailable()) {
      this.push(j, {
        kind: "dim",
        text: "⇢ this gateway build cannot deliver a clarify question — agents are told to ask in prose until it is upgraded (docs/clarify-over-the-runs-api.md)",
      });
      // `Jobs` owns no journal — the assistant does — so this is the panel log, and the job carries the
      // fact (summary.clarifyUnavailable) for whoever writes the journal the reader actually reads.
      this.onLog(`run ${j.id}: this gateway build cannot deliver a clarify question (${CLARIFY_REFUSAL})`);
      j.clarifyUnavailable = true;
      this.emit(j);
    }
    if (evt.event === "run.usage") {
      // Live snapshot pushed at each tool boundary (context / cache / latency / throughput). Merge, so
      // a field this snapshot does not carry keeps the previous real value instead of blanking.
      const stats = statsFromUsage(evt.usage);
      if (stats) {
        j.stats = { ...(j.stats || {}), ...stats };
        this.emit(j);
      }
    }
    if (evt.event === "run.steered") this.onEvent({ type: "job", job: this.summary(j) });
    // A run that hits a flagged command parks at ``waiting_for_approval`` and emits this once. The
    // card carries the request (redacted command + the choices the host allows) so the answer can be
    // posted back to the same run instead of going through the CLI's TTY prompt.
    if (evt.event === "approval.request") {
      // How long the reader has. Unlike `clarify.request` (which names `timeout_s` when the gateway registered
      // the prompt for a local viewer) an approval request carries no window, so it comes from the same
      // `approvals.timeout` the gateway reads — and the deadline is measured from the EVENT's own clock, not
      // from arrival: every `_run_event` carries `timestamp`, and a request replayed out of the run's buffer
      // arrives late, so a deadline counted from arrival would quietly extend a window the gateway has closed.
      const arrival = Date.now();
      const fromEvent = Number(evt.timeout_seconds ?? evt.timeoutSeconds ?? evt.timeout_s);
      const seconds = Number.isFinite(fromEvent) && fromEvent > 0 ? fromEvent : this.approvalWindowSeconds();
      const stamped = Number(evt.timestamp) * 1000;
      const started = Number.isFinite(stamped) && stamped > 0 && stamped <= arrival ? stamped : arrival;
      j.approval = {
        // The SSE payload does not always name the prompt (this gateway's approval.request carries no
        // request_id), so keep whatever identifier it does offer and resolve the rest from the run's
        // pending_controls before answering.
        requestId: [evt.request_id, evt.requestId, evt.prompt_id, evt.promptId, evt.id].find((v) => typeof v === "string" && v) || null,
        command: String(evt.command || evt.description || ""),
        choices: Array.isArray(evt.choices) && evt.choices.length ? evt.choices : ["once", "deny"],
        // When the gateway started waiting and when it will stop: the card draws a countdown from these, and
        // the sweep in `sweepApprovals` takes the box away at `deadline` instead of leaving a prompt up that
        // can only answer `approval_not_pending`.
        timeoutSeconds: seconds,
        at: new Date(started).toISOString(),
        deadline: started + seconds * 1000,
      };
      // The mirror of `clarify.request`'s `j.questionDone = null` below: a NEW request is a new park, and the
      // previous approval's record must not hide its box (approvalPrompt), make `approvalPending()` answer "nothing
      // is parked" about a run the gateway is holding, or leave the row's awaiting-approval badges dark.
      j.approvalDone = null;
      // A steer refusal belonged to the step that was running then: the run is parked again, so answering this is
      // what moves it.
      j.steerRefused = null;
      // THE WAIT ON A PERSON STARTS HERE (queue row 1256), under its own name: waiting on an approval is not thinking
      // time, so the card can say "waiting 6 min on an approval" instead of calling the turn slow. The clock is the
      // gateway's own stamp when it sent one (`started` above), so a replayed request does not shorten the wait.
      openPark(j, "approval", started);
      // The record every surface reads is written HERE, where the panel learns of the request: the card is drawn
      // from this same `j.approval`, so a permission the reader can see and the history cannot is not possible.
      this.reportApproval(j, "ask");
      this.emit(j);
    }
    // The agent's `clarify` tool parks the run on a question the same way a flagged command parks it
    // on an approval. The gateway publishes the prompt as `clarify.request` with its own prompt id, so
    // the card can carry it and answer through `/v1/runs/{id}/clarify`. Choices arrive already carrying
    // the tool's "(Recommended)" suffix; the panel renders them verbatim, so a label can never drift
    // from what the tool offered.
    if (evt.event === "clarify.request") {
      // HOW LONG THE READER HAS, from the gateway's own clock and nowhere else. The event carries `timeout_s`
      // when the gateway registered the prompt for a local viewer, and that number IS
      // `tools/clarify_gateway.get_clarify_timeout()` for this prompt, so it wins; every other turn arrives
      // without one, and then the window is the panel's one resolution of the same config the gateway reads
      // (`clarifyWindow`, lib/hermes-config.js `clarifyWindowSeconds`: `clarify.timeout`, else
      // `agent.clarify_timeout`, else the default the gateway ships). A 0/negative answer there means the
      // gateway waits indefinitely, which gets no countdown at all.
      //
      // There is deliberately no constant in this file: the panel once drew an hour over a gateway that gave
      // up at 90 s because its own default was a copied-in 3600, and a card that counts down to a window the
      // gateway will not honour is worse than a card with no clock. `windowFrom` is kept on the record so a
      // reader (and a test) can tell the gateway's own statement from the config's.
      const fromEvent = Number(evt.timeout_s);
      let windowSeconds = Number.isFinite(fromEvent) && fromEvent > 0 ? fromEvent : 0;
      let windowFrom = windowSeconds ? "the gateway's own timeout_s for this prompt" : null;
      if (!windowSeconds && typeof this.clarifyWindow === "function") {
        try {
          const win = this.clarifyWindow();
          if (win && !win.unlimited && Number(win.seconds) > 0) {
            windowSeconds = Number(win.seconds);
            windowFrom = `the gateway's window for a clarify (${win.source || "config"})`;
          }
        } catch {
          /* no countdown is better than a wrong one */
        }
      }
      const at = Date.now();
      // The card's record of WHAT THIS TURN WAS DOING, written here because this is the only moment the live job
      // still carries it: `j.question` is nulled the moment the prompt settles, and a late answer has to know the
      // thread, the asking turn, the task rows, the brief line and the run's own statement of what the answer was
      // for. The digest is bounded and shaped in lib/clarify-answer.js; a card from an older build carries none,
      // and its late answer says so instead of implying a resume.
      const resumeAt = new Date(at).toISOString();
      const promptId = [evt.prompt_id, evt.request_id, evt.id].find((v) => typeof v === "string" && v) || null;
      const deadline = windowSeconds ? at + windowSeconds * 1000 : null;
      // THE BODY IS STORED BOUNDED. A worker's question is whatever its run raised, and a looping one used to be
      // stored whole: the card drew it whole, the history kept it whole and the owner ask quoted it whole. The bound
      // is the same 8000 ASK_TEXT_CAP guards the assistant's own ask with (lib/clarify-body.js), and the two counts
      // ride beside the text so every surface can name the cut instead of dropping it quietly.
      const body = boundQuestion(clarifyText(evt.question));
      // WHAT THE CARD WILL DRAW AS BUTTONS. The run's own choices when it passed any; otherwise a numbered list at
      // the end of the prompt, read back as the options it always was (lib/clarify-numbered-choices.js). The lift is
      // one read, stored on the record, so the card and the room's lettered message cannot offer two different sets.
      const askedChoices = (Array.isArray(evt.choices) ? evt.choices : []).map(String).filter((c) => c.trim());
      const liftedRead = askedChoices.length || evt.multi_select ? null : numberedChoices(body.text);
      const lifted = liftedRead
        ? { head: liftedRead.head, options: liftedRead.options, letters: liftedRead.options.map((_, i) => WAIT_LETTERS[i] || "") }
        : null;
      // THE SHAPE GATE. A body over 500 words, or fewer than four clickable choices, is bounced back to the asking
      // agent ONCE with the exact fix. The marker is written before the POST, so a replayed event cannot spend a
      // second bounce on the same ask, and a bounce that cannot be delivered falls through to the raise below with
      // the warning: a run parked on a question with no card is the one outcome this must never produce.
      const ask = checkAsk({ question: body.text, choices: askedChoices, lifted });
      if (this.clarifyShape && !ask.ok && !j.clarifyShapeBounce) {
        j.clarifyShapeBounce = {
          at: new Date(at).toISOString(),
          promptId,
          words: ask.words,
          offered: ask.offered,
          error: ask.error,
        };
        this.push(j, {
          kind: "dim",
          text: `⇢ bounced the agent's clarify back once: ${ask.why} - it was told to keep the question under 500 words and pass four options`,
        });
        this.emit(j);
        void this.bounceClarify(j, ask.error, promptId)
          .then((sent) => {
            // The gateway took the bounce, so the run is writing a new ask. Nothing else to do here.
            if (sent && sent.ok) return;
            // THE BOUNCE DID NOT LAND. The run is still parked on a prompt nobody can see, so the card is raised
            // anyway, carrying the shape warning. This is the second pass the gate is written for.
            this.consume(j, evt);
          })
          .catch(() => this.consume(j, evt));
        return;
      }
      const shapeVerdict = (() => {
        try {
          return checkChoices(askedChoices.length ? askedChoices : (lifted ? lifted.options : []));
        } catch {
          return null;
        }
      })();
      // A SECOND bad attempt is annotated, not hidden: the warning is part of the verdict the card, the history and
      // the popup all read, so it cannot be dropped by one surface while another draws it. It is written only when
      // a bounce was actually spent on this job (`clarifyShapeBounce`), so a gate that is off, or a first ask that
      // was never bounced, leaves the shape exactly as it always was.
      const bounced = this.clarifyShape && !ask.ok && Boolean(j.clarifyShapeBounce);
      const shape = shapeVerdict && bounced ? { ...shapeVerdict, warning: ask.warning } : shapeVerdict;
      const card = {
        // The question's IDENTITY, not its arrival. One key per prompt: a re-ask (see `reaskQuestion`)
        // updates this record in place, and every list that shows a wait — the room's message, the
        // alert, the HUMAN rotation — keys off this instead of inventing a second entry for the same
        // question. `requestId` is the gateway's own prompt id; only a prompt that names none falls
        // back to its arrival, and even then the field is written once and never rewritten.
        key: `clarify:${j.id}:${promptId || new Date(at).toISOString()}`,
        requestId: promptId,
        question: body.text,
        // What the run raised and what the bound dropped, in characters. `cut` is 0 for an ordinary question, which
        // is what makes the card's cut line appear only where there is something to say.
        questionChars: body.chars,
        questionCut: body.cut,
        choices: askedChoices,
        // THE LIFT, when the run passed no choices and the prompt ended in a numbered list: the text before the list
        // and the options it named, with the room's letter for each. Null for every card that carries real choices,
        // so the card draws `choices` and never second-guesses the run.
        lifted,
        // The card's SHAPE against the four-direction rule (docs/clarify-juggling-design-2026-11-24.md section 1):
        // how many choices the card will offer, which of Finish:/Deeper:/Route:/Ask: are present, and whether the
        // recommended one is first. Classified at the only seam the panel owns. The gate above bounces the FIRST bad
        // ask; a second one is raised with `warning` on this verdict, which every surface draws. `checkChoices` is
        // total; the try is belt and braces, because a throw inside this object literal would be exactly the card
        // that never reaches the reader.
        shape,
        // What the reader is meant to OPEN before answering: a label plus an http(s) URL or a local file path. The
        // card draws one anchor per entry in a reserved section, and the opener behind it is the panel's own
        // (lib/open-url.js), so a link to a file lands in whatever browser the reader has registered, not a
        // hard-coded one. Normalized here, once, because the envelope is somebody else's and lib/clarify-links.js is
        // where that shape is known; an absent or unusable field is [] and the card then draws no section at all.
        //
        // AND THE PROSE IS READ TOO: an assistant turn's clarify tool has no links field (measured on six of its own
        // cards, all `links: []`), so a report it named in the question was never recorded as a deliverable and the
        // reader could not find it again. `linksFromQuestion` lifts every absolute path and URL the text names, keeps
        // only the files the filesystem backs right now, and puts them on this same record - which is both what the
        // card anchors and what the deliverables store adopts with this card's key.
        links: linksFromQuestion({
          links: evt.links,
          text: body.text,
          isFile: (p) => {
            try {
              return statSync(p).isFile();
            } catch {
              return false;
            }
          },
        }),
        // What the turn was working on, for a late answer (lib/clarify-answer.js). Captured here, on the card's own
        // record, and carried onto `questionDone` by the close, so an answer that arrives after the run has ended
        // still starts from the work that asked instead of from a bare question.
        context: resumeContextFor(j, { at: resumeAt }),
        multiSelect: Boolean(evt.multi_select),
        // The tree the question's relative file targets belong to: the run's own cwd (or the tree it was cut into),
        // written HERE because this is the only moment the panel knows it. The card carries it back with the click,
        // and the route refuses a relative target that arrives without one - the alternative was a guess, and the
        // guess looked in the project's checkout while the run sat in a worktree of it.
        base: questionBaseFor(j),
        // null when there is no known window: the card then draws no bar at all. `deadline` is counted from
        // arrival, which is a second or two AFTER the gateway began waiting, so the countdown is optimistic by
        // that much and the card draws it with a tilde; `windowFrom` says where the number came from.
        timeoutSeconds: windowSeconds || null,
        deadline,
        windowFrom,
        at: new Date(at).toISOString(),
        // How many times the panel has asked the reader again about THIS prompt, and when the last
        // one went out. Zero is the first ask, which is the question itself.
        reasks: 0,
        lastAskedAt: null,
        // THE PERMANENT HAND-OFF. Written at the raise, from the composition root's routing answer
        // (`clarifyOwnerFor`), so the control is on the card's FIRST paint and not added by a later event. `offered`
        // false still draws the control, disabled, with the reason in `why`. Null only when this panel has no roster
        // at all (a bare Jobs in a test), and then the card draws no row and settles exactly as before.
        ownerAsk: this.ownerAskFor(j, { now: at, deadline }),
      };
      // TWO PROMPTS OF ONE CALL CAN BE IN FLIGHT TOGETHER, and `j.question` is ONE slot.
      //
      // The gateway's clarify callback asks one card per question and publishes the next the instant the previous
      // one settles (gateway/run_turn_runner.py `_clarify_callback_sync`, the `for index, entry in enumerate(questions)`
      // loop), so the second `clarify.request` can land while the first card is still on screen and the reader's
      // answer is still on its way. Writing it here replaced the first card; `noteAnswered` then nulled the record
      // under whichever prompt was parked, and the second question was never drawn at all. Measured on this board,
      // turn f139a143 (2026-12-14): the second request arrived at 20:38:31.264Z, the first answer was written at
      // 20:38:31.389Z, and the history closed the second question at 20:39:00.018Z as "the turn moved past this
      // question" about a card the reader never saw.
      //
      // So a prompt that arrives while another is parked is HELD, not written over: it goes on `questionsPending`
      // (its own key, its own deadline, its own history row), the card lists it as waiting, and it is promoted to
      // the card the moment the parked one is answered (`promotePendingQuestion`). A single-question call never
      // queues anything, so its card is byte for byte what it always was.
      const parked = j.question && typeof j.question === "object" ? j.question : null;
      if (parked && String(parked.key || "") !== String(card.key || "")) {
        const pending = Array.isArray(j.questionsPending) ? j.questionsPending : [];
        const queuedAt = pending.findIndex((q) => q && String(q.key || "") === String(card.key || ""));
        if (queuedAt >= 0) pending[queuedAt] = card;
        else pending.push(card);
        j.questionsPending = pending;
        // Its history row is written NOW, marked `unshown`: its ask time and its deadline are the moment the run
        // asked, and the marker is what lets a row that dies before the card reaches it read as "unasked" instead
        // of as a question the reader ignored. `promotePendingQuestion` clears it when the card draws it.
        this.noteQuestionAsked(j, card, { unshown: true });
        this.push(j, {
          kind: "dim",
          text: `⇢ another question arrived for this turn while the card above is still open - it waits its turn (${pending.length} waiting)`,
        });
        this.emit(j);
        return;
      }
      j.question = card;
      j.questionDone = null;
      // THE WAIT ON A PERSON STARTS HERE (queue row 1256), under its own name for the same reason an approval is: a
      // run parked on a question is not a slow model, and the two must not share a number.
      openPark(j, "clarify", at);
      // The history keeps the question. `j.question` is nulled the moment this prompt settles and only re-asked
      // prompts ever get a text back, so the one list that has to remember every question the reader was asked is
      // written HERE, from the record the card will draw, and never reconstructed from `questionDone` later.
      this.noteQuestionAsked(j, card);
      this.emit(j);
    }
    // `clarify.settled` is published when the prompt leaves the run's pending controls: answered here,
    // answered on another surface, withdrawn by a stop, or timed out. Either way the box must go, and a
    // box that was never answered here says so instead of looking like a decision the reader made.
    if (evt.event === "clarify.settled") {
      const id = String(evt.prompt_id || evt.request_id || "");
      if (j.question && (!id || !j.question.requestId || id === j.question.requestId)) {
        // AN ANSWER THIS PANEL IS ALREADY DELIVERING OWNS THE SETTLE. The gateway publishes `clarify.settled` the
        // moment it takes an answer - before the POST's own response reaches `noteAnswered` - so closing here would
        // null the prompt and write "closed unanswered" a few milliseconds before the answer itself is written down.
        // That is exactly the row the reader was shown: the close at 04:01:29.771Z, the answer at 04:01:29.877Z.
        // While the POST is in flight the answer writes the row; if that POST fails, the question stays and the next
        // settle (or the run's own end) closes it with the word it can defend.
        if (!this.questionAnswerInFlight(j.id, j.question.requestId || null)) {
          // No answer was taken here, or `noteAnswered` would already have written one: the prompt was withdrawn by a
          // stop, by its own deadline on the gateway's side, or answered on another surface the panel cannot see. The
          // row must say so rather than look answered, and a deadline that has passed is the one cause it can name.
          this.closeQuestion(j, { why: closedWhyFor({ deadline: j.question.deadline }) });
          this.emit(j);
        }
      }
    }
    if (evt.event === "approval.responded") {
      // Keep ONE line of what was decided, under the turn it belonged to — the prompt itself is
      // gone the moment it is answered.
      j.approvalDone = {
        choice: String(evt.choice || ""),
        // The prompt is cleared the moment the answer is accepted, so keep whichever copy still
        // remembers what was approved — otherwise the collapsed line loses the command when the
        // panel was the surface that answered.
        command: j.approval?.command || j.approvalDone?.command || "",
        // WHICH prompt this decided, when the gateway names it: a run can still list the control for a moment after
        // its POST, and this is what stops the settled park being rebuilt as a new box (`adoptParkedApproval`) or a
        // second record opened for it. Null when the event names none, as this gateway's often does.
        requestId: [evt.prompt_id, evt.request_id, j.approval?.requestId].find((v) => typeof v === "string" && v) || null,
        at: new Date().toISOString(),
      };
      // The gateway's own word, not this panel's: an answer the panel sent was already written by
      // `noteApprovalAnswered`, and the store's settle is idempotent, so this only writes the case where somebody
      // answered on another surface. Recorded before the box goes, while `j.approval` still names the request.
      this.reportApproval(j, "answered", { choice: String(evt.choice || ""), by: "another surface" });
      j.approval = null;
      this.emit(j);
    }
    // The gateway names its terminal events `run.completed` / `run.failed` / `run.cancelled` / `run.interrupted`
    // — the same fact `hermes chat --format stream-json` ended every turn with as `{"type":"result",
    // "exit_code":n}`. The prefix has to come off before the match: without it the ONE event that ends a turn
    // is the one branch that never fires, every run settles on the 15s poll instead, and an exit code carried
    // by the result event alone is never read. (Measured on a stub gateway: every turn settled on the poll
    // clock, one tick late; the real gateway hid it by closing the stream, which makes `follow()` poll at once.)
    const terminal = String(evt.event || "").startsWith("run.") ? String(evt.event).slice(4) : "";
    if (TERMINAL_RUN.has(terminal)) {
      const status = terminal;
      // A run the gateway ended on its own — a shutdown, or a stop from another surface. Recorded as the
      // process's own termination so the notice says who ended it instead of guessing from a status word.
      if (status === "interrupted") this.terminate(j, "gateway", { detail: evt.error || "" });
      this.scanTurnUrls(j);
      this.push(j, runResultLine(status, evt));
      this.settle(j, status, evt);
    }
    // A run-level error can arrive without one of the terminal events (a stream that dies mid-turn),
    // and it leaves the turn unusable: drop the question so no reload resurrects a dead approval.
    if (evt.event === "error" && j.approval) {
      // The turn died with the request still up: nobody can answer it, and the record says the gateway let it go.
      this.reportApproval(j, "expired", { why: "the gateway no longer holds it" });
      j.approval = null;
      this.emit(j);
    }
    // Same for a question: a dead turn cannot take the answer, and a box left offering one is worse
    // than no box. `questionDone` keeps the record that it was never answered.
    if (evt.event === "error" && j.question) {
      this.closeQuestion(j, { why: "the turn ended" });
      this.emit(j);
    }
  }

  // THE ANSWER THE RUN HANDED OVER AT THE END, PUT WHERE THE CARD DRAWS.
  //
  // `settle()` keeps the gateway's finished answer on `j.finalMessage`, and a card draws the RECORDED LINES: when a
  // gateway hands the answer over only with its terminal event, the record holds the run's reasoning, its calls and
  // its result line and no assistant text at all, so the done card painted a console with no answer in it while the
  // text sat in the run record. Measured on a row seeded with that shape (a throwaway panel, the panel's own
  // renderer): the console ended on the reasoning row and the result line, 221 characters of console and none of the
  // 460 that `finalMessage` held, and no `.turn-peek` either, because the peek is fed from the recorded text lines
  // (public/turns.js `turnPeekLine`) and there were none.
  //
  // THE FIX IS THE RECORD, NOT A SECOND RENDERER. The answer is written where every reader already looks - the
  // console, the folded turn's peek, the transcript search - and the label above it says how it got here, so it can
  // never be read as prose that streamed. A turn that did stream its answer already has a text line and is left
  // exactly as it was; a turn with neither answer records nothing.
  //
  // The line is pushed, not emitted as a frame with `mode`: it is a recorded line like any other, not a delta
  // pretending to have happened. `push()` appends it after the run's own result line, which is where the live card's
  // append lands too, so a reload and the card the reader is watching draw the same order.
  //
  // @returns {boolean} true when this wrote the answer into the record.
  recordTerminalAnswer(j, out) {
    return this.recordRunAnswer(j, out, { why: "the run handed its answer over whole when it ended" });
  }

  // THE RUN'S ANSWER, WRITTEN ONCE - the one method both salvage paths go through.
  //
  // `recordTerminalAnswer` is the settle's path (the answer arrived only on the terminal event) and `adoptRun` is the
  // boot's (a run the panel lost the stream to, adopted finished). Both used to append the run's `output` to the
  // record with no question asked, so a turn whose deltas had already been recorded grew a SECOND copy of its whole
  // answer under itself: job efc02de0 holds its 1,907-character answer twice (lids 2487919 and 2487921), the copy
  // after the result line pushed by the boot's adopt, and that is the reader's 00:36 screenshot.
  //
  // So the record is COMPARED first (`answerInLines`, lib/jobs/console-lines.js: whitespace-normalised, one line or
  // several) and nothing is appended when it already carries the words. What was decided is written down either way
  // (`j.answerSalvage`, persisted), because a salvage that silently appends nothing and a salvage that silently
  // appends a copy look exactly alike to the next reader of the store - and the second one is the defect.
  //
  // @returns {boolean} true when this wrote the answer into the record.
  recordRunAnswer(j, out, { why = "", label = null } = {}) {
    const text = String(out || "").trim();
    if (!text) return false;
    const lines = Array.isArray(j.lines) ? j.lines : (j.lines = []);
    const held = answerInLines(lines, text);
    const at = new Date().toISOString();
    if (held) {
      j.answerSalvage = { at, why, chars: text.length, appended: false, matchedLid: held.lid ?? null, how: held.how };
      return false;
    }
    // The sentence over the answer has to be true of THIS record: when the run streamed a paragraph and its own last
    // word is different text, "it was never streamed as a delta" is a claim the console above it contradicts. A caller
    // that passes its own label still wins, and "" still suppresses the row.
    const streamedProse = lines.some((l) => l && l.kind === "text" && String(l.text ?? "").trim());
    const said = label === null ? (streamedProse ? TERMINAL_ANSWER_LABEL_OVER_PROSE : TERMINAL_ANSWER_LABEL) : label;
    if (said) this.push(j, { kind: "dim", text: said });
    this.push(j, { kind: "text", text, src: "salvage" });
    const lid = lines.length ? lines[lines.length - 1].lid ?? null : null;
    j.answerSalvage = { at, why, chars: text.length, appended: true, lid, how: "appended" };
    return true;
  }

  settle(j, runStatus, run = {}) {
    if (!isLiveJobStatus(j.status)) return;
    j.status = TERMINAL_STATUS[runStatus] || "failed";
    // THE RUN'S OWN END RELEASES ITS TREE AT ONCE (queue row 1265). The ledger entry is what holds a tree whose card
    // the store lost; once the run has ended, holding it would refuse the next worker for no reason. The release
    // needs no runs-API read: this IS the run's own terminal event, which is the same authority `runStateOf` asks.
    this.releaseRunHold(j.runId, `the run settled ${j.status}`);
    // THE QUESTION IS ANSWERED (queue row 1222): an unreadable read marks a card as owing one, and a card that
    // later settles on the run's own terminal event owes nothing any more. The two fields are the whole record of
    // that question, so they go with the settle rather than outliving it on a card that reads done.
    j.awaitingGateway = false;
    j.liveness = null;
    // The run answered for itself, so a park on an unserved profile is spent (queue row 1030): the hold only ever
    // stood in for an answer the prefix would not let the panel have.
    j.profileHold = null;
    // A run that ends having sent nothing says so ONCE, in the wait row the subscribe wrote - not as a second line,
    // and not as a clock left ticking under a finished card. `eventCount` is this panel's own count, so the sentence
    // is about what the panel heard from the gateway, which is the only thing it can honestly claim.
    if (!j.eventCount) this.noteNoEventAtSettle(j);
    // The store's final numbers land with the settle. Drop the row the running-era reads cached, so the first
    // settled read is fresh without forcing maxAgeMs 0 on every later snapshot.
    forgetSessionUsage(j.sessionId || j.thread);
    // The turn is over: anything it left running dies here, before the panel writes the card. A git helper that
    // outlived its run is exactly what leaves a `land --check` (or a watcher) burning CPU after the card says
    // done. One scope, one line, and the run's own `finalise` below is not delayed by it.
    try {
      // Kills are async since 2026-11-09 (lib/child-tree.js `killTree`): the count lands beside the loop,
      // and `finalise` below is not delayed by it — the same shape this call always had.
      const ended = this.children?.killScope?.(scopeForJob(j.id), "the run settled");
      Promise.resolve(ended || 0)
        .then((n) => {
          if (n) this.onLog(`run ${j.id} settled: ${n} helper process(es) killed with the turn`);
        })
        .catch(() => {});
    } catch (e) {
      this.onLog(`run ${j.id} settled: child cleanup failed (${String((e && e.message) || e)})`);
    }
    // ...and the containers this tree left behind go with it, on the same moment and for the same reason: a
    // `docker run -d` is not in the run's process tree, so lib/child-tree.js cannot see it. ONE CALL into
    // lib/container-teardown.js - the labels are the contract, this tail is only the clock - fired and forgotten so
    // the settle never waits for a daemon. A tree with a live sibling run is not ENDING: that run's containers stay.
    {
      const settlingTree = treeOfJob(j);
      void teardownSettledTree({
        tree: settlingTree,
        liveInTree: Boolean(settlingTree) && liveJobsInTree([...this.jobs.values()], settlingTree, { exceptId: j.id }).length > 0,
        log: this.onLog,
      });
    }
    // THE RUN'S OWN SCRATCH FOLDER IS THE RUN'S LIFETIME, NOT THE DISK'S (queue row 1453). The spawn prompt names
    // `<scratchDir>/<job id>` and nothing used to end it: 1,277 stale folders and 89 GB stood under %TEMP%/wag, 49 of
    // them holding a bearer token in a file a worker wrote by hand. The removal is fired and forgotten like the
    // container teardown above - a run's folder can hold a copied checkout - and lib/paths.js `sweepRunScratch` is
    // where the guards live (its own folder, this run's id, no live holder). A settle whose removal fails is logged
    // and left to the bounded press in Settings, never retried here.
    void sweepRunScratch({
      scratchDir: this.scratchDir,
      id: j.id,
      jobs: [...this.jobs.values()].filter((other) => other !== j),
      log: (line) => this.onLog(String(line)),
    }).catch((e) => this.onLog(`scratch: run ${j.id}: the settle sweep failed (${String((e && e.message) || e)})`));
    // The run's own last word, when its terminal result carried one. It is NOT the same as the transcript:
    // the gateway publishes the finished answer on the terminal event, and a turn can end with prose that
    // never arrived as a delta.
    const said = String(run.output ?? "").trim();
    if (said) j.finalMessage = said;
    if (run.usage) j.tokens = { total: run.usage.total_tokens ?? null, input: run.usage.input_tokens ?? null, output: run.usage.output_tokens ?? null };
    const finalStats = statsFromUsage(run.usage);
    if (finalStats) {
      j.gatewayStats = { ...(j.gatewayStats || {}), ...finalStats };
      j.stats = { ...(j.stats || {}), ...finalStats };
    }
    // Throughput needs the finished turn's output tokens and wall clock, both only true here.
    this.fillStats(j);
    if (run.error) j.error = j.error || String(run.error);
    // `unknown_execution` is not this turn failing — it is the SESSION fenced, and every turn posted behind it will
    // fail the same way in about three seconds. Name it while the card is on screen, with the control that clears it;
    // "run failed" alone is the line that let ten of these stack up on panel-assistant-3.
    if (String(j.error || "") === "unknown_execution") this.push(j, runFenceLine(j.thread));
    if (run.pending_steer) j.error = j.error || `steer arrived after the last tool boundary: ${String(run.pending_steer).slice(0, 160)}`;
    j.endedAt = new Date().toISOString();
    // ...and the turn's own context figure lands with the clock: fillStats ran a moment ago without an end stamp,
    // and this one reads the gateway's call lines inside the window that stamp just closed (queue row 1104).
    this.fillContextGrowth(j);
    // A park cannot outlive its turn either: the run has ended, so nobody can answer this, and the record says the
    // turn ended rather than waiting for the next history read to guess at a reason.
    this.reportApproval(j, "expired", { why: "the turn ended" });
    this.retireRegisteredApproval(j, j.approval, { choice: "deny", why: "the turn ended" });
    j.approval = null;
    // A question cannot outlive its turn either: the clarify waiter is gone once the turn returns.
    if (j.question) this.closeQuestion(j, { why: closedWhyFor({ deadline: j.question.deadline, status: j.status }) });
    // The paragraph that was still streaming ends with the turn: flush it before the controller is
    // aborted, or the last fragments of the answer never reach the card. The live reasoning preview
    // gets the same flush, and the row's "still thinking" mark stops here: the store read that follows
    // replaces the preview with the recorded blocks.
    this.flushText(j);
    this.closeReasoning(j);
    // ...and the answer the gateway handed over only with its terminal event is put where the card, the folded
    // turn's peek and the transcript search all read it: the console's own lines. `flushText` above has already
    // written any paragraph that did stream, so this reads the finished record and cannot duplicate one.
    this.recordTerminalAnswer(j, said);
    j.streaming = false;
    j.inflight = [];
    clearTimeout(j.timer);
    clearTimeout(j.reasoningTimer);
    j.reasoningTimer = null;
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.onLog(`run ${j.id} ${j.status}${j.runId ? ` (${j.runId})` : ""}`);
    // The exit status, the duration and the notice payload, from the run's terminal result and whatever this
    // panel did to it. The tree is measured after it: git is the slow part and the card does not wait for it.
    this.finalise(j, { runStatus, run });
    this.emit(j);
    // Anything the agent wrote with a shell only shows up in git's untracked list once the turn is
    // over, so the artifacts button is filled in here as well as from write_file events.
    void this.sweepArtifacts(j);
    void this.measureTree(j);
    // The stage timer (§6): a stage whose exit is the reviewer's answer does not hold THIS run open — the timed
    // re-check is registered on the tree here and the turn ends. Best-effort inside the settle: a book that refused
    // the write is a tree with no timer and a log line, never a finished run turned into a failed one.
    try {
      const review = this.registerPipelineWait(j);
      // No reviewer's answer is what this stage exits on, so the hold this run was cut under is now a SETTLED hold: the
      // stamp starts the window in which the panel's timer owns the advance (lib/pipelines.js `HOLD_OWNER_MS`), and after
      // it the queue's own pass may read the settle rather than wait for a ticker.
      if (!review) this.stampPipelineHold(j, { now: Date.now() });
    } catch (e) {
      this.onLog(`pipeline wait for ${treeOfJob(j) || j.thread}: ${String((e && e.message) || e)}`);
    }
    // THE ONE WAVE ADVANCE THIS SETTLE OWNS (lib/waves-driver.js, through server.js). Deferred to the next turn of the
    // event loop so the card is painted, the tree measured and this settle returned before a sweep starts anything; the
    // driver reads the queue AFTER its own sweep, so the row it acts on is the settled one. Best-effort: a driver that
    // throws is a log line, never a finished run turned into a failed one.
    if (this.onTurnSettled) {
      const settle = { job: j.id, runId: j.runId || null, thread: j.thread || null, tree: treeOfJob(j), status: j.status, at: j.endedAt };
      setImmediate(() => {
        try {
          Promise.resolve(this.onTurnSettled(settle)).catch((e) => this.onLog(`wave advance for ${settle.tree || settle.thread}: ${String((e && e.message) || e)}`));
        } catch (e) {
          this.onLog(`wave advance for ${settle.tree || settle.thread}: ${String((e && e.message) || e)}`);
        }
      });
    }

    // A steer that arrived after the agent's last tool boundary is handed back instead of consumed. It used to be
    // replayed as a new turn on the spot, which started a second answer while the reader believed they were
    // correcting the first - and, with a subagent still out, before its result could even exist. It now comes back
    // to the reply box as a draft, so sending it is a decision rather than a surprise.
    const pending = String(run.pending_steer || "").trim();
    if (pending) {
      j.pendingSteer = { text: pending, at: Date.now() };
      this.push(j, { kind: "dim", text: "⇢ that steer missed the turn's last tool boundary — it is back in the reply box, unsent" });
    }
  }

  /**
   * THE DOOR A RUN ID BELONGS TO (queue row 1029): the card carrying that run id answers with its own base and key;
   * an id no card carries answers the panel's door, which is what every caller did before this existed. Asked by
   * the reset path, the only caller that holds run ids BEFORE it has a card to read (a store's request id).
   */
  doorForRunId(runId) {
    const id = String(runId || "").trim();
    const holder = id ? [...this.jobs.values()].find((x) => x && String(x.runId || "") === id) || null : null;
    return this.doorFor(holder);
  }

  // What the RUNS API says about ONE run, for the disruption re-issue (docs/using-the-board.md, "Worktree reuse").
  // GET /v1/runs/<id> is the authority `poll` already settles a live card with, so a run the gateway has ended is
  // answerable even while the panel's own card still says running: that stale word is exactly what the row says
  // must not decide. A 404 is reported as `gone`, never as `dead` - the gateway forgetting a run is not the run
  // ending - and an unreachable API is `read:false`, so a caller refuses rather than assuming either way.
  // Read only: nothing is written, settled or pushed.
  async runStateOf(runId, { gateway = null } = {}) {
    const id = String(runId || "").trim();
    // A HOLDER THE JOB STORE NO LONGER CARRIES STILL NAMES ITS DOOR (queue row 1265): the run ledger records the
    // profile and base that accepted the run, and a caller reading a ledger entry passes them here. Without them the
    // read would fall back to the panel's own listener, and a run posted to any other profile would be asked at a
    // door that never accepted it.
    const named = gateway ? jobDoor(gateway, this.api) : null;
    if (!id) return { read: false, gone: false, status: "", runId: "" };
    // WHICH DOOR ASK ABOUT IT (queue row 1029): one resolver call answers the base and the key for this run id - the
    // card that carries it, else the panel's own listener, which is what this call always did (queue row 1027).
    const door = named || this.doorForRunId(id);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${door.url}/v1/runs/${encodeURIComponent(id)}`, { headers: this.headersOf(door), signal: ctrl.signal });
      if (res.status === 404) {
        // An unserved profile is not the gateway forgetting the run (queue row 1030): it is a prefix refusal, and the
        // caller gets `unserved` so a disruption pass refuses instead of reading the run as gone.
        const unserved = await this.profileUnservedIn(res, door);
        if (unserved) return { read: false, gone: false, status: "", runId: id, unserved };
        return { read: false, gone: true, status: "", runId: id };
      }
      if (!res.ok) return { read: false, gone: false, status: "", runId: id };
      const run = await res.json();
      return { read: true, gone: false, status: String(run?.status || "").trim().toLowerCase(), runId: id };
    } catch {
      return { read: false, gone: false, status: "", runId: id };
    } finally {
      clearTimeout(timer);
    }
  }

  // Ask the status endpoint for the truth and settle on it. Covers a stream that never opened and a
  // terminal event that was missed, so a card cannot stay "running" forever.
  //
  // A 404 HERE IS THE MEASURED HANG (queue row KEY-741984): the gateway said it has no record of this run, and this
  // method used to answer with a bare `return` - nothing settled, nothing written, the card went on saying running
  // until somebody else's sweep noticed (and with no assistant configured, `sweepOrphanedRuns` never runs at all).
  // It now hands the question to the bounded re-read, which is the same ask a stream that ends without a terminal
  // event makes, so one card cannot be settled two different ways.
  async poll(j) {
    if (!j.runId || !isLiveJobStatus(j.status)) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    t.unref?.();
    try {
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}`, { headers: this.headersFor(j), signal: ctrl.signal });
      // A 404 IS READ, NOT ASSUMED (queue row 1030): the profile prefix refuses with `profile_unknown` when the live
      // gateway stops serving a named profile, and that parks the card at once rather than leaving it to the sweep.
      if (res.status === 404) {
        const unserved = await this.profileUnservedIn(res, this.doorFor(j));
        if (unserved) {
          this.parkOnProfile(j, unserved);
          return null;
        }
        const why = "a status read answered 404";
        const verdict = await this.confirmRunStatus(j, { why });
        await this.settleOnRunStatus(j, verdict, { why });
        return verdict;
      }
      if (!res.ok) {
        // THE RUNS API ANSWERED AND REFUSED TO DESCRIBE THE RUN (queue row 1234): a 5xx, a refused key, a route this
        // build does not serve. That is as unreadable as a socket that never answered, so it takes the same bounded
        // read. A card with an OPEN stream is left to that stream: the poll is only its backstop.
        if (j.streamOpen) return null;
        const why = `a status read answered HTTP ${res.status}`;
        const verdict = await this.confirmRunStatus(j, { why });
        await this.settleOnRunStatus(j, verdict, { why });
        return verdict;
      }
      // A RUN THE POLL FINDS ALREADY ENDED, ON A CARD WHOSE STREAM WAS GONE: the same settling the lost stream itself
      // does, mark included (queue row 1234). A card that spent time on the poll and then ended here was resolved
      // without a stream too, and the mark is what says so.
      const run = await res.json();
      if (j.streamGone && TERMINAL_RUN.has(String(run?.status || "").trim().toLowerCase())) {
        await this.resolveWithoutStream(j, run, { why: "a status read found the run ended after its stream was gone" });
        return null;
      }
      this.applyRunAnswer(j, run);
      return null;
    } catch {
      // A POLL THAT CANNOT REACH THE RUNS API IS NOT EVIDENCE OF LIFE (queue row 1234). While a stream is open it is
      // the better witness and this read is only a backstop, so a failed backstop is left to it. On a card with no
      // stream this poll is the ONLY evidence, and the old silent `catch` retried it for ever: a card nobody could
      // hear was a card nobody could ask about. Hand it to the same bounded read the lost stream uses, which ends in
      // a terminal status or in the third state - never in another tick with nothing written.
      if (!isLiveJobStatus(j.status) || j.streamOpen) return null;
      const why = "a status read could not reach the gateway";
      const verdict = await this.confirmRunStatus(j, { why });
      await this.settleOnRunStatus(j, verdict, { why });
      return verdict;
    } finally {
      // Cleared on EVERY path: a fetch that rejects (a closed gateway, a refused port) used to skip this clear and
      // leave a ref'd 8 s timer behind on each attempt, and that is what held a whole test process open long after
      // its last test (test/assistant-attachment-spawn.test.js lingered until the run was cancelled).
      clearTimeout(t);
    }
  }

  // WHAT THE STATUS ENDPOINT'S 200 MEANS FOR A CARD, in one place: the execution generation every control call is
  // fenced on, a park this panel never heard about, and the run's own terminal word. `poll` and the bounded re-read
  // both land here, so the transient-stall path and the polling path cannot read the same answer two ways.
  applyRunAnswer(j, run) {
    if (!j || !run) return false;
    // A CARD THAT HAS ALREADY SETTLED IS NOT ASKED AGAIN. Two observers of one terminal run - a poll and the bounded
    // re-read, or two polls racing before the first settle flips the status - each pushed the result line BEFORE
    // `settle()` saw there was nothing left to do, so one run's ending was recorded twice: job cecdeb7e holds its
    // "run completed · tokens ..." row twice (lids 2488093 and 2488094). The line is the record of an ending, and a
    // run ends once.
    if (!isLiveJobStatus(j.status)) return false;
    // The session-authority gateway fences its control calls on this number: an approval posted without it is
    // rejected as invalid_params, not as a bad choice. Keep it for every control call.
    if (Number.isFinite(Number(run.execution_generation)) && Number(run.execution_generation) > 0) {
      j.executionGeneration = Number(run.execution_generation);
    }
    // A run that says it is PARKED on an approval this card does not hold: the event never reached this panel (a
    // stream that dropped across the request, a restart that re-attached the run without its park). The run's own
    // `pending_controls` is the request, so the box and the permission record are rebuilt from it - otherwise the
    // gateway waits on a person nobody ever asked. Only a parked run is looked at, so a healthy turn pays one
    // array scan it already paid for the status word.
    if (String(run.status || "") === "waiting_for_approval" && !j.approval) {
      const controls = Array.isArray(run.pending_controls) ? run.pending_controls : [];
      this.adoptParkedApproval(j, controls.find((c) => (c.kind || "approval") === "approval"));
    }
    // AND A CLARIFY PARK THIS CARD DOES NOT HOLD (queue row 1748), one screen down from the approval: a dropped
    // stream or a restart that re-attached the run without its park leaves a live card holding no question while
    // the gateway waits on one. A terminal run is skipped - it is about to settle, and a question adopted under it
    // would only be closed by the settle that follows.
    if (!TERMINAL_RUN.has(String(run.status || "").trim().toLowerCase())) {
      const controls = Array.isArray(run.pending_controls) ? run.pending_controls : [];
      this.adoptParkedQuestion(j, controls.find((c) => String(c?.kind || "") === "clarify"));
    }
    if (TERMINAL_RUN.has(run.status)) {
      this.scanTurnUrls(j);
      this.push(j, runResultLine(run.status, run));
      this.settle(j, run.status, run);
      return true;
    }
    return false;
  }

  // THE BOUNDED RE-READ, ONCE PER CARD (queue row KEY-741984). Six reads about half a minute apart (the budget is
  // lib/run-status-retry.js's, and the card's own journal line prints it), a 200 answered through `applyRunAnswer`,
  // and never more than one ask in flight per card: `poll` ticks every 2 s on a poll-only card and every 15 s as a
  // backstop, so without this a single 404 would start a second and third walk over the same run.
  async confirmRunStatus(j, { why = "the run's event stream ended" } = {}) {
    if (!j?.runId || !isLiveJobStatus(j.status)) return null;
    if (j.confirming) return j.confirming;
    const budget = runStatusRetryBudget(this.runStatusRetry);
    const ask = readRunStatusBounded({
      retry: this.runStatusRetry,
      probe: ({ timeoutMs }) => this.runProbe(j, { timeoutMs }),
    }).then((verdict) => {
      const took = Math.round(verdict.elapsedMs / 1000);
      this.onLog(
        `run ${j.id}: ${why} — ${verdict.verdict} after ${verdict.attempts}/${budget.attempts} status read(s) in ${took}s` +
          ` (${answersText(verdict.answers)})${j.runId ? ` for ${j.runId}` : ""}`,
      );
      return verdict;
    });
    j.confirming = ask;
    try {
      return await ask;
    } finally {
      if (j.confirming === ask) j.confirming = null;
    }
  }

  // What the re-read earned, written once. Returns TRUE when the card has left the live statuses (so a caller
  // looping on the stream can stop), FALSE when the gateway still has the run and watching should go on.
  //
  // The vocabulary is the one this panel already had - `interrupted` with `runGone` for a run nobody there has,
  // `interrupted` with the chip still offered for one nobody could be asked about, a profile park for a prefix
  // that refused - and nothing here invents a status. What is new is that a LIVE card can reach them without a
  // boot: the measured hang was a live card and a 404.
  //
  // AND THE RUN'S OWN ENDING (queue row 1234): a run the gateway has ALREADY ended, read while this panel had no
  // event stream for it, settles the card here and now, on the run's own status, with its files saved, its park
  // withdrawn and its tree released - the way POST /api/jobs/stop settles one, and marked as resolved without a
  // stream so a reader can tell it from an ending the panel watched. The measured zombie was exactly this card: its
  // run had landed while the card still read `running` and held a tree and a queue slot. A read that could not
  // reach the gateway at all leaves the card UNKNOWN, retryable and holding nothing, because nothing was learned
  // about the run. No branch here reaches a bare return: a lost stream ends in a terminal status, a park, or the
  // third state the sweep keeps asking about.
  async settleOnRunStatus(j, verdict, { why = "" } = {}) {
    if (!j || !verdict) return false;
    if (!isLiveJobStatus(j.status)) return true;
    if (verdict.verdict === "answered") {
      const said = String(verdict.run?.status || "").trim().toLowerCase();
      // The gateway has ended this run: settle on the run's own word instead of waiting for a poll tick that the
      // measured card never got.
      if (TERMINAL_RUN.has(said)) return this.resolveWithoutStream(j, verdict.run, { why });
      // Still going: the run is the gateway's, so the card stays live and the poll keeps reading it.
      return false;
    }
    if (verdict.verdict === "held") {
      // The prefix refused, so nothing was learned about the run: the card is parked on its profile and stays live.
      this.parkOnProfile(j, verdict.profileUnserved);
      return true;
    }
    if (verdict.verdict === "gone") {
      // The gateway's own word twice, a wait apart, and the boot that answered it: the card closes and says so.
      return this.markRunGone(j, { proof: verdict.boot || null });
    }
    // Nothing answered. That is a fact about the QUESTION, not about the run, so the card takes the third state:
    // unknown, retryable, holding nothing, with the read that failed recorded beside it.
    return this.markRunWithoutAnswer(j, verdict, { why });
  }

  // A CARD WHOSE STREAM IS GONE AND WHOSE RUN HAS ENDED (queue row 1234). Everything the reader's stop does, with
  // the status taken from the run instead of from a stop: the files are committed first, the park is withdrawn, the
  // card settles on the run's own terminal word, and the tree stops being held. `resolvedWithoutStream` is the mark
  // the card carries, so "the panel watched this end" and "the panel found it already ended" are two different
  // readings and neither has to be inferred from a log.
  async resolveWithoutStream(j, run, { why = "" } = {}) {
    if (!j || !isLiveJobStatus(j.status)) return true;
    const said = String(run?.status || "").trim().toLowerCase();
    if (!TERMINAL_RUN.has(said)) return false;
    // THE FILES FIRST, before the card is written: the same rule the reader's stop and a reap follow.
    const salvage = await this.salvageRun(j, { reason: `the run ended (${said}) while this panel had no stream for it` }).catch((e) => ({
      ok: false,
      why: String((e && e.message) || e),
    }));
    // A park on an unserved profile was a hold on a LIVE card; the run's own ending spends it, exactly as `settle`
    // spends it for a streamed terminal event.
    j.profileHold = null;
    // The run's own result, on the card, before the clock stops: the same pair a terminal stream frame writes.
    this.scanTurnUrls(j);
    this.push(j, runResultLine(said, run));
    this.settle(j, said, run);
    j.awaitingGateway = false;
    j.reconciled = true;
    j.liveness = null;
    const released = this.releaseTree(j);
    j.resolvedWithoutStream = {
      at: new Date().toISOString(),
      runId: j.runId || null,
      runStatus: said,
      status: j.status,
      why: String(why || "").trim() || null,
      salvage: salvage?.committed ? { sha: salvage.sha || null, files: salvage.files || 0 } : null,
      released,
    };
    const saved = salvage?.committed
      ? `; ${salvage.files} file${salvage.files === 1 ? "" : "s"} saved as ${String(salvage.sha || "").slice(0, 10)}`
      : "";
    this.push(j, {
      kind: "dim",
      text: `⇢ resolved without a stream: the gateway had already ended run ${j.runId} (${said}) and this panel had no stream to watch it on, so the card settled on the run's own status${saved}`,
    });
    this.onLog(
      `run ${j.id}: resolved without a stream - the gateway had already ended ${j.runId} (${said}); card ${j.status}${released.freed ? ", tree released" : `, tree still held by ${released.heldBy.join(", ")}`}`,
    );
    this.emit(j);
    this.schedulePersist();
    return true;
  }

  // THE THIRD STATE OUT OF A LOST STREAM (queue row 1234). A card whose events are gone and whose runs API cannot be
  // read has learned nothing about its run: it must not claim an ending, and it must not go on polling a question
  // nobody answered. It becomes `unknown` - not live, not settled, retryable - and the poller and the stream stop.
  // The tree is NOT released: the run may still be executing in it, so the work stays where it is.
  markRunWithoutAnswer(j, verdict, { why = "" } = {}) {
    if (!j) return false;
    const last = Array.isArray(verdict?.answers) ? verdict.answers[verdict.answers.length - 1] : null;
    const wrote = this.markRunUnanswered(j, {
      probe: {
        reachable: false,
        status: last?.status ?? null,
        error: verdict?.error || `no answer in ${verdict?.attempts ?? "?"} read(s)`,
      },
    });
    if (!wrote) return !isLiveJobStatus(j.status);
    clearInterval(j.poller);
    j.poller = null;
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    // The wall-clock guard and the reasoning ticker belonged to a LIVE card; nothing here is live any more, and a
    // ref'd timer left behind is a process that never ends (the same leak `markInterruptedByRestart` closes).
    clearTimeout(j.timer);
    j.timer = null;
    clearTimeout(j.reasoningTimer);
    j.reasoningTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.onLog(`run ${j.id}: ${why || "the run's stream is gone"} - the gateway could not be read about ${j.runId}, so the card is unknown and retryable, holding nothing`);
    this.emit(j);
    this.schedulePersist();
    return true;
  }

  // A run lives in the gateway, not in this process, so a restart tells this panel nothing about the turn it lost:
  // `load()` no longer writes that turn off at all - it leaves the card UNKNOWN. Every card a restart left waiting
  // for an answer, every card still holding the third state, and every `interrupted` card an older build wrote off,
  // is asked once what the gateway now says about its run. The decision itself lives in settleRestoredRun() below,
  // so the manual re-attach chip takes the same one.
  async reconcileRestored() {
    // THE LEDGER IS ASKED BEFORE THE CARDS ARE (queue row 1265): an entry whose run the gateway has ended is released
    // here, so a tree is not held one boot longer than the run that held it. A read that cannot be made keeps the
    // entry, which is the whole point of the file.
    try {
      await this.sweepRunHolds({ why: "boot" });
    } catch {
      /* a ledger read that failed proves nothing about any run, and must not stop the cards below being asked */
    }
    const lost = [...this.jobs.values()].filter(
      (j) =>
        j.runId &&
        !j.reconciled &&
        !j.runGone &&
        (j.awaitingGateway || j.status === "interrupted" || j.status === UNKNOWN_JOB_STATUS),
    );
    const done = [];
    for (const j of lost) {
      const { action } = await this.settleRestoredRun(j);
      if (action) done.push(j.id);
    }
    if (done.length) this.schedulePersist();
    return done;
  }

  // THE BOOT PASS THAT CLOSES WHAT THE PANEL CANNOT BE WATCHING (queue row 1077). A restore asks about the RUNS the
  // store still carries; this asks about every SESSION the gateway lists, which is the other half of the same
  // question: a bounce ends runs without anybody stamping `ended_at` on their sessions, so the gateway holds a pile
  // of sessions that read open for ever, a re-attach pass is handed sessions that look live and link to nothing, and
  // a row can read stale while its session reads running.
  //
  // The rules (the module's own header has the measured case and the four safeguards): a session a LIVE job names is
  // never touched - that is the one-live-agent rule, and the left-alone half is what the re-attach path needs; a
  // session whose run the runs API still knows is reported by run id and tree instead of closed; a session this
  // panel did not open is never closed; a list that never arrived closes nothing.
  //
  // `runPointers` is where a LOST job record still leaves a run id: a queue row's own `runId` and `worktree`, which
  // outlive a reset or trimmed job store. It is caller-supplied because the queue belongs to lib/assisting, not here.
  async reconcileBootSessions({ runPointers = [], ...over } = {}) {
    const liveSessions = () => {
      const ids = new Set();
      for (const j of this.jobs.values()) {
        // AN UNRESOLVED CARD'S SESSION IS NOT AN ORPHAN (queue row 1207): the run it names may still be alive in the
        // gateway, so the session must not be closed before the question is answered. This pass protects what the
        // panel is still holding a card for, which is wider than what is currently running.
        if (!j || !(isLiveJobStatus(j.status) || j.status === UNKNOWN_JOB_STATUS)) continue;
        for (const id of [j.thread, j.sessionId]) {
          const session = String(id || "").trim();
          if (session) ids.add(session);
        }
      }
      return ids;
    };
    return reconcileSessionsAtBoot({
      door: this.panelDoor(),
      liveSessions,
      runPointers: Array.isArray(runPointers) ? runPointers : [],
      runStateOf: (id) => this.runStateOf(id),
      log: (m) => this.onLog(String(m)),
      ...over,
    });
  }

  // THE decision on a restored card's run, and the THREE answers it can take (queue row 1207). The boot reconcile
  // walks every unresolved card through it, the orphan sweep retries the ones nobody answered for, and the
  // NOT-RUNNABLE chip's press runs the one card the reader pointed at through the very same call - so they can never
  // disagree about what the gateway's answer means, and there is no second implementation to drift.
  // `pointers`, when the caller looked them up, are handed to the write-off path; they never change the decision.
  //
  //   ALIVE            200 and the run has not ended -> `running`, re-attached (reattachRestored);
  //   UNKNOWN OR GONE  a 404, or the gateway's own `unknown` word -> `interrupted` with the reason recorded,
  //                    because neither answer is a run anything here can watch or steer;
  //   NO ANSWER        unreachable, a 5xx, a status nobody recognises -> the card stays `unknown`: it holds no
  //                    tree and counts as no run, and the question is still owed, so a later pass asks again.
  //                    This is the state the old code got wrong in both directions - `running` invented life and
  //                    `interrupted` invented an ending.
  //
  // ONE probe per card, even when the boot listen callback and `resumePending()` both walk the list: the card holds
  // the promise while the ask is in flight, and the second pass awaits that same answer instead of printing a second
  // "re-attached" line (measured on the arch review: B.two_reconcile_passes).
  async settleRestoredRun(j, { pointers = null } = {}) {
    if (!j) return { action: null, probe: null };
    if (j.reconciling) return j.reconciling;
    const ask = this.decideRestoredRun(j, { pointers });
    j.reconciling = ask;
    try {
      return await ask;
    } finally {
      if (j.reconciling === ask) j.reconciling = null;
    }
  }

  async decideRestoredRun(j, { pointers = null } = {}) {
    const p = await this.runProbe(j);
    // THE PREFIX REFUSED: nothing was learned about the run, so the card is parked on its profile and left
    // unresolved (queue row 1030). Writing it off here is the dead run the row forbids - a restored card is exactly
    // the card a profile removed across a restart would meet first.
    if (p.profileUnserved) {
      this.parkOnProfile(j, p.profileUnserved);
      return { action: "held", probe: p };
    }
    if (p.reachable && p.known === true) {
      // It kept the run and the run has ended: the run's own result decides the card.
      if (TERMINAL_RUN.has(String(p.run?.status))) {
        this.adoptRun(j, p.run);
        return { action: "adopted", probe: p };
      }
      // THE GATEWAY DECLINED TO DESCRIBE IT (its own `unknown` word): that is not a live run, and a restored card is
      // never the "only starting" run a single unknown answer can be. The row's own rule is that the gateway's
      // unknown or gone word settles the card as `interrupted` with the reason recorded - the chip stays, because a
      // later ask may still find the run, but the card stops claiming to be alive on an answer that is not one.
      if (String(p.run?.status || "") === UNKNOWN_RUN_STATUS) {
        const wrote = this.markInterruptedByRestart(j, {
          by: "gateway",
          detail: `the gateway answered unknown for run ${j.runId} and has not described it since`,
          reason: `the gateway answered unknown for run ${j.runId} - it is neither running nor finished there, so nothing here can watch or steer this turn`,
        });
        return { action: wrote ? "unknown-run" : null, probe: p };
      }
      // It still HAS the run: this card is not a write-off. The panel lost the stream, not the run, so re-attach
      // and let the run settle through the same path every other live turn does - the outcome is adopted when it
      // actually finishes, and until then the card is steerable again.
      return { action: this.reattachRestored(j, p.run) ? "reattached" : null, probe: p };
    }
    // It answers, and has no record of this run any more: the promise a write-off used to make ("the gateway
    // still has run X, so it will finish on its own") is dead the moment the run leaves the gateway, and a card
    // that keeps it never resolves. Say what is known instead. markRunGone is idempotent, and its `false` (the
    // wording is already on the card) is NOT a decision — a second pass must not claim to have changed anything.
    if (p.reachable && p.known === false) return { action: this.markRunGone(j, { pointers, proof: p.boot || null }) ? "gone" : null, probe: p };
    // The gateway was asked and gave no verdict: unreachable, a 5xx, a status nobody here recognises. Nothing was
    // learned about the run, so nothing may be written about it - the card stays UNKNOWN, retryable, holding no
    // tree and counting as no run, and the sweep or the chip asks again.
    const wrote = this.markRunUnanswered(j, { probe: p });
    return { action: wrote ? "unanswered" : null, probe: p };
  }

  // THE THIRD STATE, written where the old code wrote the restart's verdict (queue row 1207). A status read that
  // never reached the gateway is a fact about the QUESTION, not about the run: the run may be alive or gone, and
  // this panel knows neither. The card therefore stays `unknown` - it holds no tree (isLiveJobStatus excludes it),
  // refuses no SPAWN, is not busy on its thread, and is not counted by anything that counts running - while the
  // pending marker stays true so every later pass knows an answer is still owed. Nothing is terminated, nothing is
  // finalised, and no clock is stopped: nobody saw this turn end.
  //
  // The one thing it does record is the answer it did not get (`liveness`), so the card can say why it is still
  // unresolved and a reader can see the panel tried. It is written once per distinct failure, not once per sweep.
  markRunUnanswered(j, { probe = null, at = null } = {}) {
    if (!j || !j.runId) return false;
    if (!isLiveJobStatus(j.status) && j.status !== UNKNOWN_JOB_STATUS && !j.awaitingGateway) return false;
    const when = at || new Date().toISOString();
    const http = Number(probe?.status) || null;
    const why = String(probe?.error || (http ? `the gateway answered HTTP ${http}` : "the gateway gave no answer"));
    const before = j.liveness ? `${j.liveness.http || ""}|${j.liveness.error || ""}` : "";
    j.status = UNKNOWN_JOB_STATUS;
    j.awaitingGateway = true;
    j.endedAt = null;
    j.liveness = { at: when, verdict: "unanswered", http, error: why };
    const line = `⇢ this panel asked the gateway about run ${j.runId} and got no verdict (${why}) - the card stays unresolved, holds no tree and can be asked again`;
    if (before !== `${http || ""}|${why}`) {
      this.push(j, { kind: "dim", text: line });
      this.onLog(`run ${j.id}: no verdict about ${j.runId} (${why}) - left unresolved, retryable, holding nothing`);
      this.schedulePersist();
    }
    this.emit(j);
    return true;
  }

  // What the NOT-RUNNABLE chip's press does: ask the gateway about this one card's run and take that same decision.
  // The answer says what happened and carries the card as it now stands; the card itself is repainted by the job
  // events the decision emits, the way the boot reconcile's cards are.
  async reattachNow(id, { pointers = null } = {}) {
    const j = this.jobs.get(String(id || ""));
    if (!j) return { ok: false, code: "unknown_job", error: "unknown job" };
    if (!j.runId) return { ok: false, code: "no_run", error: "this turn has no run id, so there is nothing to ask the gateway about" };
    // Two cards offer the press: an `interrupted` one whose run may still exist, and an `unknown` one the panel has
    // never had an answer for (queue row 1207). Both are questions, and the same decision answers both.
    if (j.status !== "interrupted" && j.status !== UNKNOWN_JOB_STATUS) {
      return { ok: false, code: "not_interrupted", error: `this card is not interrupted or unresolved (${j.status}) - there is nothing to ask the gateway about` };
    }
    const { action, probe } = await this.settleRestoredRun(j, { pointers });
    if (action && action !== "unanswered") return { ok: true, action, runId: j.runId, pointers: pointers || null, card: this.summary(j) };
    // A press that got no answer from the gateway: the card keeps the third state and says so, and the next press
    // or the next sweep asks again. Nothing was invented about the run.
    if (action === "unanswered") {
      return {
        ok: false,
        code: probe?.reachable ? "gateway_unreached" : "gateway_unreachable",
        error: `the gateway cannot answer about run ${j.runId} right now${probe?.error ? `: ${probe.error}` : probe?.status ? ` (HTTP ${probe.status})` : ""} - the card stays unresolved and can be asked again`,
        runId: j.runId,
        pointers: pointers || null,
        card: this.summary(j),
      };
    }
    // The gateway answered that it has no record of this run and the card already says so (markRunGone's no-op
    // above): the press is still answered with the verdict it just confirmed, without a second line or write.
    if (probe.known === false) return { ok: true, action: "gone", already: true, runId: j.runId, pointers: pointers || null, card: this.summary(j) };
    if (!probe.reachable) {
      return { ok: false, code: "gateway_unreachable", error: `the gateway cannot be asked about run ${j.runId} right now${probe.error ? `: ${probe.error}` : ""}`, pointers: pointers || null, card: this.summary(j) };
    }
    return { ok: false, code: "gateway_unknown", error: `the gateway answered ${probe.status} for run ${j.runId} — that is not a verdict on the run, so the card is left as it is`, pointers: pointers || null, card: this.summary(j) };
  }

  // The run outlived the panel, so the card is not a write-off: this panel lost the STREAM, not the run. Put it
  // back to `running` — that is what makes it steerable again and what lets the run's own terminal event decide its
  // outcome — and subscribe to its stream once more.
  //
  // `load()` stopped the clock at the last line this panel saw, which was the right answer while the card read
  // "interrupted" and the wrong one now: a live run has a live clock, and the duration measured when it really ends
  // is then the run's own span rather than this panel's uptime. The verdicts reached while the panel could not
  // watch — the restart's error and the notice built from it — go with the interrupted status, and `finalise`
  // rebuilds them on the way out.
  reattachRestored(j, run = {}) {
    if (!j?.runId) return false;
    // THE ENDING THIS CARD ALREADY REPORTED, read before the re-attach clears it (queue row 1250). A card the panel
    // marked `interrupted` (or an older build `failed`) while it could not watch the run has already written a result
    // line, and a watch on it may already have fired "ended failed". The gateway has now answered that the same run is
    // still going, so that ending was never the run's: it is withdrawn below, once, because `completion` and `outcome`
    // are cleared here and a second re-attach arrives with nothing left to withdraw.
    const ended = [j.completion, j.outcome].find((e) => e && String(e.word || "").trim()) || null;
    // The session-authority gateway fences its control calls on this number and the store does not keep it: a
    // re-attached card without it could watch the run but never steer it, which is the same lie in a new place.
    if (Number.isFinite(Number(run.execution_generation)) && Number(run.execution_generation) > 0) {
      j.executionGeneration = Number(run.execution_generation);
    }
    j.status = "running";
    j.awaitingGateway = false;
    j.reconciled = true;
    j.endedAt = null;
    j.error = "";
    j.completion = null;
    j.outcome = null;
    // The question is answered, so the record of the answer nobody gave is gone: a card that was `unknown` is a
    // running card now, and the next restart asks for itself (queue row 1207).
    j.liveness = null;
    delete j.restoredLive;
    // It is back: whatever a 404 said about this run before, the gateway has it now, so there is nothing left to
    // ask about and no gone wording for the card to carry into its next life.
    j.runGone = false;
    // And no refusal from the run's previous step: the gateway is holding it now, so the Steer control is offered
    // again once the card draws.
    j.steerRefused = null;
    // Once per run: the sweep in `sweepOrphanedRuns` re-attaches a run whose stream dropped, and this flag is what
    // keeps the two paths from re-attaching each other in a loop.
    j.reattached = true;
    this.push(j, { kind: "dim", text: `⇢ the panel restarted while this was running — the gateway still has run ${j.runId}, so this card is re-attached to it and can steer it again` });
    // ONE LINE, on its own transcript, for the ending nobody else retracts. The watch notice that already read
    // "ended failed" lives in the reader's alerts and this card cannot rewrite it; what it can do is stop its own
    // record from ending a run that has not ended.
    if (ended) {
      const withdrawn = withdrawnEndingLine(ended);
      if (withdrawn) this.push(j, { kind: "dim", text: withdrawn });
    }
    // A RESTORED CARD THE GATEWAY IS STILL HOLDING PARKED ON A QUESTION (queue row 1748). The job store keeps
    // `questionDone` and never the live prompt, so this card came back from disk with no `j.question` at all while
    // the run is parked on one - and the history row for that prompt then read closed over a question the reader
    // could still answer (see `adoptParkedQuestion`). The run's own pending control is the request; rebuild it
    // BEFORE the emit below, so the first paint of the restored card already draws the question.
    const pendingControls = Array.isArray(run.pending_controls) ? run.pending_controls : [];
    this.adoptParkedQuestion(j, pendingControls.find((c) => String(c?.kind || "") === "clarify"), { emit: false });
    // REBUILD THE CARD FROM THE RUN'S OWN EVENT LIST (queue row 1636). A card restored from the store carries the last
    // snapshot the store took and the tail of a console (120 lines kept, 60 served), and its `lastSeq` cursor made the
    // next subscribe resume AFTER that snapshot: the count froze at the stored number and no line arrived, so a live
    // run looked exactly like a dead one. Clearing the cursor is what asks the gateway for the run's WHOLE list - the
    // subscribe then carries no `Last-Event-ID`, `follow()` resets the streamed half of the console at line 0, and the
    // replay refills it. `countFrom` is the record of the rebuild: the count derived from it never falls, and a
    // truncated list is stated as a floor rather than passed off as the run's total.
    const priorCount = Number.isInteger(j.toolCallCount) ? j.toolCallCount : 0;
    j.countFrom = {
      source: "gateway-events",
      at: new Date().toISOString(),
      priorCount,
      priorSeq: Number.isInteger(j.lastSeq) ? j.lastSeq : null,
      replayCount: 0,
      newCount: 0,
      truncated: false,
    };
    j.lastSeq = null;
    this.push(j, {
      kind: "dim",
      text: `⇢ this card is re-read from the gateway's own event list, so the lines and the tool count below are the run's: the store held ${priorCount} call(s) and this count only rises from there`,
    });
    // The backstops the process took with it: `follow()` polls the status endpoint once when a stream ends, and
    // nothing else would ask again, so a stream that drops a second time would leave the card running for good. The
    // wall-clock cap is deliberately NOT re-armed: it is a per-panel-run budget, and a run older than the cap would
    // be killed here for nothing but this panel's own downtime.
    clearInterval(j.poller);
    j.poller = setInterval(() => void this.poll(j), j.streamMode === "poll" ? POLL_ONLY_MS : POLL_BACKSTOP_MS);
    this.onLog(`run ${j.id}: the gateway still has this run (${j.runId}) — re-attached instead of writing it off`);
    this.emit(j);
    void this.follow(j);
    return true;
  }

  // A restored card whose run the gateway no longer has. The write-off this replaces told the reader the run "will
  // finish on its own"; a 404 is that promise breaking, and the card would otherwise carry it for as long as it sits
  // on the board — the run is gone from the gateway, nobody here ever saw it end, and no later ask will do better.
  // This is the panel saying what it knows, not a verdict on the agent's work: the status stays `interrupted` and the
  // tree is still measured, so the reader can see whether the work landed.
  // `pointers` is how the manual press goes one better than the boot reconcile: the ONE answer that leaves the
  // reader with nothing to click says where the work is (the tree) and what became of it (the PR), when the caller
  // looked those up. It never changes the decision — only what the card says on top of it.
  markRunGone(j, { pointers = null, proof = null } = {}) {
    if (!j || !j.runId) return false;
    // A card the restart left awaiting an answer is written off here too: the gateway HAS answered, and the answer
    // was that it no longer has the run. That is the one case where `interrupted` is the gateway's own word, not
    // the panel's guess. The third state counts as pending for the same reason (queue row 1207): a 404 is the
    // answer its question was owed.
    const pending = j.awaitingGateway || j.status === "running" || j.status === "starting" || j.status === UNKNOWN_JOB_STATUS;
    if (j.status !== "interrupted" && !pending) return false;
    // THE GATEWAY HAS NO RUN, SO THE RUN HOLDS NO TREE (queue row 1265). This is the one 404 the ledger act accepts:
    // the door that accepted this run says it has no such run, and a run lives in one gateway process, so nothing is
    // executing it. Without this release the entry would hold the tree for ever against a card that already records
    // the run is gone.
    this.releaseRunHold(j.runId, `the gateway no longer has run ${j.runId} (404)`);
    // The one fact a 404 settles, recorded before the wording guard below: there is no run here to re-attach to any
    // more, so the card stops offering the chip even when its wording is already the settled one.
    j.runGone = true;
    // WHO PROVED IT (lib/gateway-boot.js): the boot the answering gateway named, else the pid and start time its own
    // state file records. Taken ONCE and kept on the card, because the sentence below must not change between two
    // calls: `markRunGone` is idempotent by comparing it, and an uptime re-measured a second later would rewrite a
    // settled card every time a sweep asked.
    if (!j.gatewayBoot) j.gatewayBoot = proof || restartProof({ identity: gatewayIdentity() });
    const quoted = proofText(j.gatewayBoot);
    // WHO RESTARTED. A card this process was WATCHING lost the GATEWAY; a card restored from the store lost the
    // PANEL that was watching it. From the reader's side it is the same hole in the record, and the sentence says
    // which of the two happened instead of blaming the wrong process.
    const lostPanel = Boolean(j.awaitingGateway) || Boolean(j.restoredLive) || j.status === "interrupted";
    const who = lostPanel ? "the panel" : "the gateway";
    const text = quoted
      ? `${who} restarted while this was running — the gateway no longer has run ${j.runId} (it is now ${quoted}), so its outcome was never seen here`
      : `${who} restarted while this was running — the gateway no longer has run ${j.runId}, so its outcome was never seen here`;
    if (j.error === text) return false; // already said, and there is nothing to add: no second line, no second write
    j.status = "interrupted";
    j.awaitingGateway = false;
    j.reconciled = true;
    j.endedAt = j.endedAt || lastSeenIso(j);
    j.error = text;
    // The record says who ended it and on what evidence, not only what the card reads: `termination` is what the
    // completion notice takes its outcome and reason from (lib/completion.js outcomeFrom).
    this.terminate(j, "gateway", { detail: quoted ? `the gateway no longer has run ${j.runId}; it answered as ${quoted}` : `the gateway no longer has run ${j.runId}` });
    // The card's outcome and notice were built from whatever this panel said at the time — the promise included.
    // Rebuild both from the wording above, rather than leaving the notice carrying the sentence a 404 just disproved.
    j.outcome = null;
    j.completion = null;
    // WHATEVER THE TURN HAD ALREADY SENT STAYS. A half-written answer is the reader's only record of the work, and
    // this verdict is about the RUN, not about the words it got out before the process died: flush the paragraph
    // still being streamed into a real line, and stop the clocks that were ticking under it.
    this.flushText(j);
    this.closeReasoning(j);
    j.streaming = false;
    j.inflight = [];
    clearTimeout(j.timer);
    j.timer = null;
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.push(j, { kind: "result", text: `the gateway has no record of run ${j.runId} any more — this panel never saw its outcome, so the turn stopped mid-flight` });
    for (const line of runGonePointerLines(pointers)) this.push(j, line);
    this.finalise(j);
    this.emit(j);
    this.onLog(`run ${j.id}: the gateway no longer has this run (${j.runId}) — no outcome was ever seen here${quoted ? `; it answered as ${quoted}` : ""}`);
    return true;
  }

  // A turn this panel was not watching when it ended. The status is the gateway's; the duration is the last moment
  // this panel saw it work, because nobody here saw the end; and the answer the gateway kept is put back on the
  // console, or a finished turn would show a tail that stops at a tool call and reads as if it died there.
  adoptRun(j, run, { why = null } = {}) {
    j.status = TERMINAL_STATUS[run.status] || "failed";
    // THE GATEWAY HAS SAID THIS RUN ENDED, SO IT HOLDS NO TREE (queue row 1265). This path settles a card whose
    // ending the panel never watched; without the release the ledger entry would keep the tree refused until the
    // next boot sweep, which is the "for ever" the row's third test rules out.
    this.releaseRunHold(j.runId, `the gateway answered ${String(run.status || "terminal")} for this run`);
    j.awaitingGateway = false;
    j.reconciled = true;
    // A failed run's own error is the card's error; an adopted run that ended cleanly clears whatever the panel
    // said while it could not watch (a restart's promise, a steer refusal).
    j.error = run.error ? String(run.error) : "";
    if (run.usage) j.tokens = { total: run.usage.total_tokens ?? null, input: run.usage.input_tokens ?? null, output: run.usage.output_tokens ?? null };
    const finalStats = statsFromUsage(run.usage);
    if (finalStats) {
      j.gatewayStats = { ...(j.gatewayStats || {}), ...finalStats };
      j.stats = { ...(j.stats || {}), ...finalStats };
    }
    j.endedAt = j.endedAt || lastSeenIso(j);
    const at = new Date(j.endedAt).toLocaleTimeString();
    this.push(j, {
      kind: "result",
      text: `run ${run.status} in the gateway · ${why || `this panel lost the stream at a restart and last saw it at ${at}`}`,
    });
    // A question or an approval cannot outlive its turn: the run has ended, so nobody is parked on either any
    // more, and a settled card that still drew the box offered an answer to a turn that can never read it. The
    // question keeps the record that this panel never answered it, exactly as `settle()` does.
    if (j.question) this.closeQuestion(j, { why: closedWhyFor({ deadline: j.question.deadline, status: run.status }) });
    this.reportApproval(j, "expired", { why: "the turn ended" });
    j.approval = null;
    const out = String(run.output || "").trim();
    if (out) {
      j.finalMessage = out;
      // THE ANSWER, ONCE (recordRunAnswer): a run the panel lost the stream to has usually streamed its answer into
      // the record already, and pushing the run's output over it drew the whole turn twice. The comparison is the
      // same one the settle's salvage makes, and what it decided is recorded on the job.
      this.recordRunAnswer(j, out, {
        why: `the boot reconcile adopted a finished run${why ? ` (${why})` : ""}`,
      });
    }
    this.fillStats(j);
    // WHO ENDED IT (queue row 1546). This path settles a card on the gateway's own verdict and never called
    // terminate; markRunGone and the streamed interruption both do, so an adopted ending was the one card in the
    // record with no ender. A cancellation is the word a gateway shutdown hands back, so it is stamped as the
    // gateway before finalise reads the outcome - and the queue's settle can then tell it from a stop somebody
    // asked for. Scoped to `cancelled`: completed and failed keep their own outcome, which the ender would rewrite.
    if (String(run.status || "").toLowerCase() === "cancelled") {
      this.terminate(j, "gateway", {
        detail: why ? `the gateway answered cancelled (${why})` : "the gateway answered cancelled for this run",
      });
    }
    // The run's own answer decides the exit status here, exactly as it does on the stream: the panel lost the
    // stream, not the fact of what happened.
    this.finalise(j, { runStatus: run.status, run });
    this.onLog(`reconciled run ${j.id} -> ${j.status} (${j.runId})${why ? ` — ${why}` : ""}`);
    this.emit(j);
    void this.measureTree(j);
  }

  // ---- a gateway restart this panel did not ask for --------------------------------------------
  // A run lives in the gateway. When the gateway is replaced its in-memory runs are gone: the panel's
  // event stream drops and the run's own endpoint answers 404 while /v1/capabilities answers fine. A run
  // that stops reporting is therefore either finished (take the gateway's verdict) or lost (interrupt it)
  // — and a card may never be left with neither. Nothing here touches a run without a run id: there would
  // be nothing to ask about.

  // Every run this panel believes is going, as the store's own objects (a summary drops the fields the
  // control calls need).
  runningJobs() {
    return [...this.jobs.values()].filter((j) => isLiveJobStatus(j.status));
  }

  // The live run whose tree this is, or null. Asked by the assistant's leftover sweep before it blames a tree
  // for the work left in it: a SPAWN IN into a just-finished tree makes that tree a live run's, and what is
  // uncommitted there is that run's work in progress, not a leftover. `runningJobs()` is the predicate — the
  // same one the busy-thread refusal uses, so a tree that would refuse a second agent is a tree that raises
  // no leftover. Standing rule 16 asks a reader to make this check by hand; this is the same check.
  runInTree(treePath) {
    const want = normTree(treePath);
    if (!want) return null;
    return this.runningJobs().find((j) => treeOfJob(j) === want) || null;
  }

  // What the gateway says about one run, and whether it says anything at all. `known: false` IS the answer
  // here: the gateway is up and has no record of this run id any more.
  //
  // A 404 IS READ BEFORE IT IS BELIEVED (queue row 1030). The profile prefix answers 404 `profile_unknown` when the
  // gateway stops serving a named profile, and that is not the gateway saying it has no record of the run: it never
  // looked at the run. `profileUnserved` carries that answer so the caller parks the card instead of settling it, and
  // `known` stays null - the profile said nothing about the run.
  async runProbe(j, { timeoutMs = 8000 } = {}) {
    if (!j?.runId) return { known: null, reachable: false, error: "this turn has no run id" };
    const door = this.doorFor(j);
    const budget = Math.max(500, Number(timeoutMs) || 8000);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), budget);
    try {
      const res = await fetch(`${door.url}/v1/runs/${j.runId}`, { headers: this.headersOf(door), signal: ctrl.signal });
      if (res.status === 404) {
        // THE BODY IS READ ONCE, and for two facts: the prefix's `profile_unknown` answer, and the boot a 404 can
        // name. A gateway build that knows it was replaced puts its identity here, and this is the answer that
        // proved the run gone - the freshest evidence a card will ever have.
        const body = await res.json().catch(() => null);
        const unserved = await this.profileUnservedIn(null, door, body);
        if (unserved) return { known: null, reachable: true, status: 404, profileUnserved: unserved };
        return { known: false, reachable: true, status: 404, boot: bootOfBody(body) };
      }
      if (!res.ok) return { known: null, reachable: true, status: res.status };
      const run = await res.json();
      // A PARTIAL ANSWER IS NOT AN ANSWER (queue row 1222). A 200 whose body carries no status word describes
      // nothing: the old code took it as proof of life and re-attached a card to a run nobody had described. It
      // is neither alive nor ended, so it is handed back as no verdict at all, and the caller retries or leaves
      // the card unresolved - the same treatment as a 5xx, because it is the same amount of information.
      if (!run || typeof run !== "object" || typeof run.status !== "string" || !run.status.trim()) {
        return { known: null, reachable: true, status: res.status, error: `the answer carried no run status (HTTP ${res.status})` };
      }
      return { known: true, reachable: true, status: 200, run, boot: bootOfBody(run) };
    } catch (e) {
      const timedOut = Boolean(ctrl.signal.aborted) || e?.name === "AbortError";
      return { known: null, reachable: false, timedOut, status: null, error: timedOut ? `no answer within ${budget}ms` : String((e && e.message) || e) };
    } finally {
      clearTimeout(t);
    }
  }

  // A 404 body, when the PREFIX refused rather than the run route. One read, one place: every request that can meet
  // an unserved profile asks here, so the park and the poll cannot read the same body two different ways. `body` is
  // the already-parsed answer when the caller had to read it for its own reasons (the boot a 404 names); the route
  // is only consumed when no body was handed in, because a response body can be read exactly once.
  async profileUnservedIn(res, door, body = null) {
    const profile = pickGatewayProfile(door && door.profile);
    if (!profile || profile === DEFAULT_GATEWAY_PROFILE) return null;
    let answer = body;
    if (answer === null && res) {
      try {
        answer = await res.json();
      } catch {
        answer = null;
      }
    }
    return unservedAnswerOf(answer, profile);
  }

  // PARK A LIVE RUN WHOSE PROFILE WENT AWAY (queue row 1030). A profile removed from `served_profiles` while a run is
  // executing is not a run that ended: every request for it now meets the prefix's 404 `profile_unknown`, which says
  // nothing about the run. The card therefore keeps its live status and its clocks and takes a HOLD that names the
  // profile - machine-readable, so the sweep releases it on its own the moment the served set publishes the profile
  // again, and no reader has to notice a dead card. The alternative, settling it as a gateway restart, wrote a
  // running turn off as dead for a profile that may be served again a minute later.
  parkOnProfile(j, answer, { at = Date.now() } = {}) {
    if (!j) return false;
    // An unresolved card is parked too (queue row 1207): the profile's 404 says nothing about the run, so the card
    // keeps its third state and its owed question instead of taking that answer as a verdict.
    if (!isLiveJobStatus(j.status) && j.status !== UNKNOWN_JOB_STATUS && !j.awaitingGateway) return false;
    const profile = pickGatewayProfile(answer?.profile) || pickGatewayProfile(j?.gateway?.profile);
    if (!profile) return false;
    const before = j.profileHold && j.profileHold.value === profile ? j.profileHold : null;
    j.profileHold = {
      kind: "profile",
      value: profile,
      code: String(answer?.code || "profile_unknown"),
      base: (j.gateway && j.gateway.base) || null,
      since: before?.since || new Date(at).toISOString(),
      at: new Date(at).toISOString(),
      why: `${String(answer?.message || "the gateway does not serve this profile").replace(/\s+/g, " ").trim()} - run ${j.runId || j.id} is parked, not ended; the same base is asked again when the profile is served again`,
    };
    if (!before) {
      this.push(j, {
        kind: "dim",
        text: `\u23f8 gateway profile "${profile}" is not served by the gateway - this run is parked${j.gateway?.base ? ` at ${j.gateway.base}` : ""}, not ended, and it resumes when the profile is served again`,
      });
      this.emit(j);
      this.onLog(`run ${j.id}: parked on gateway profile "${profile}" (${j.profileHold.code}) - the card stays live`);
    }
    this.schedulePersist();
    return !before;
  }

  // THE HOLD'S RELEASE, read from the served set the live gateway publishes (queue row 1030). It is the profile's own
  // fact, not a person's: the sweep asks `servedProfiles()` once per pass, so a profile that comes back releases its
  // runs without a click. No request is sent here and no run is re-posted - the card is simply asked again at its own
  // base, rebuilt from the live listener in case the gateway came back on another port.
  releaseProfileHold(j) {
    const hold = j?.profileHold;
    if (!hold) return false;
    j.profileHold = null;
    let base = (j.gateway && j.gateway.base) || null;
    try {
      base = resolveGatewayProfile(hold.value, { listener: this.panelDoor().url, requireKey: false }).base;
    } catch {
      /* the served set just proved the name, so a throw here is the listener, not the profile */
    }
    if (j.gateway) j.gateway = { profile: hold.value, base, refused: null };
    this.push(j, {
      kind: "dim",
      text: `\u25b6 gateway profile "${hold.value}" is served again - this run is being asked at ${base || "its own base"} again, and the card resumes what the gateway says`,
    });
    this.emit(j);
    this.onLog(`run ${j.id}: gateway profile "${hold.value}" is served again - the park is released`);
    this.schedulePersist();
    return true;
  }

  // One unknown answer, recorded on the card, and the verdict it adds up to. Deliberately not a verdict on the
  // first answer: a run that is only starting answers `unknown` once and then `completed`, and writing that card
  // off would end a turn the gateway is happily running. Two consecutive answers at least UNKNOWN_CONFIRM_MS
  // apart are the gateway saying the same thing twice with nothing in between; a single answer on a card already
  // past its wall-clock cap is a run that was going to be stopped anyway, so the panel stops claiming to watch it.
  // `now` is a parameter so the sweep's clock can be driven in a test without waiting out the gap.
  noteUnknownAnswer(j, probe, now = Date.now()) {
    const answers = Array.isArray(j.unknownAnswers) ? j.unknownAnswers.slice() : [];
    answers.push({
      at: now,
      http: Number(probe?.status) || 200,
      runStatus: String(probe?.run?.status || UNKNOWN_RUN_STATUS),
    });
    while (answers.length > UNKNOWN_ANSWER_CAP) answers.shift();
    j.unknownAnswers = answers;
    const last = answers[answers.length - 1];
    const prev = answers[answers.length - 2] || null;
    const confirmed = Boolean(prev) && last.at - prev.at >= UNKNOWN_CONFIRM_MS;
    const started = Date.parse(j.startedAt || "");
    const ageSeconds = Number.isFinite(started) ? Math.max(0, (now - started) / 1000) : 0;
    const pastCap = ageSeconds > this.maxRuntimeSeconds;
    const cap = `a card ${Math.round(ageSeconds)}s old, past the ${this.maxRuntimeSeconds}s wall-clock cap`;
    const pair = confirmed ? `two consecutive answers ${Math.round((last.at - prev.at) / 1000)}s apart` : "";
    const why = pastCap ? (pair ? `${pair}, on ${cap}` : `one answer on ${cap}`) : pair;
    return { gone: pastCap || confirmed, confirmed, pastCap, ageSeconds, answers, why };
  }

  // One `queued` answer with no execution generation, and the verdict it adds up to. `queued` is the gateway's word
  // for admitted-but-not-claimed; a run admitted a moment ago is legitimately queued, and one queued behind a live
  // head of its own session is too, so a single answer is not a verdict. Two consecutive answers a sweep apart, or
  // one on a card already past its wall-clock cap, is the gateway never starting it — the fence's own shape.
  // The counters live in their own field (`unclaimedAnswers`) so a `queued` answer can never be mistaken for an
  // `unknown` one, or clear that record.
  noteUnclaimedRun(j, probe, now = Date.now()) {
    const answers = Array.isArray(j.unclaimedAnswers) ? j.unclaimedAnswers.slice() : [];
    answers.push({ at: now, runStatus: String(probe?.run?.status || "queued"), executionGeneration: probe?.run?.execution_generation ?? null });
    while (answers.length > UNKNOWN_ANSWER_CAP) answers.shift();
    j.unclaimedAnswers = answers;
    const last = answers[answers.length - 1];
    const prev = answers[answers.length - 2] || null;
    const confirmed = Boolean(prev) && last.at - prev.at >= UNKNOWN_CONFIRM_MS;
    const started = Date.parse(j.startedAt || "");
    const ageSeconds = Number.isFinite(started) ? Math.max(0, (now - started) / 1000) : 0;
    const pastCap = ageSeconds > this.maxRuntimeSeconds;
    const why = confirmed
      ? `two consecutive answers ${Math.round((last.at - prev.at) / 1000)}s apart`
      : `one answer on a card ${Math.round(ageSeconds)}s old, past the ${this.maxRuntimeSeconds}s wall-clock cap`;
    return { gone: pastCap || confirmed, confirmed, pastCap, ageSeconds, why };
  }

  // The panel's answer to the gateway's `unknown_execution`: replace the session, do not end the turn.
  //
  // An admission the gateway lost pauses that session's FIFO, so a run posted to it is ACCEPTED and never
  // claimed — `queued` with `execution_generation: null`, for ever. Nothing ran, so posting the SAME request
  // again under a new session duplicates no work, and it is the repair the reader would make by hand. Doing it
  // here is what stops the next turn from walking back into the same fence: measured on this board, six turns
  // across panel-assistant, panel-assistant-3 and panel-assistant-4 failed that way between 19:18 and 19:40 on
  // 2026-11-06, each one admitted and written off, each one followed by a turn that continued the dead session.
  //
  // The card keeps its thread, its prompt and its tree; it gains `sessionReplaced` (the chip the page already
  // draws), a new session id, and a new run id from the re-post. Two cases fall back to the write-off, which
  // keeps the gateway's word on the card: a card with no `requestBody` (one the store restored after a restart),
  // and a card that has already replaced its session once — a second `unknown_execution` on a session this panel
  // opened is the gateway naming a real fault, not a fence to step around.
  async replaceLostSession(j, { why = "", runId = null } = {}) {
    if (!j || !isLiveJobStatus(j.status)) return false;
    if (j.sessionReplaced) return false;
    const body = j.requestBody;
    if (!body || !body.input) return false;
    const from = String(j.sessionId || j.thread || "");
    const to = makeThreadName(String(j.prompt || body.input || "resume"));
    // THE OLD RUN'S TREE IS NOT HELD BY A RUN THAT WILL NEVER BE CLAIMED (queue row 1265): a fenced session's run is
    // replaced below, and its ledger entry goes with it. If the re-post fails, the card is written off as before and
    // the write-off path releases the new entry too.
    this.releaseRunHold(runId || j.runId, `session ${from} was replaced, so run ${runId || j.runId} is left behind`);
    const refused = async (said) => {
      this.push(j, { kind: "dim", text: `⇢ could not replace session ${from} (${said}) — this turn is written off as before` });
      this.onLog(`run ${j.id}: session ${from} could not be replaced (${said}) — writing the turn off`);
      return false;
    };
    let res = null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20_000);
      res = await fetch(`${this.doorFor(j).url}/v1/runs`, {
        method: "POST",
        headers: this.headersFor(j),
        body: JSON.stringify({ ...body, session_id: to }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
    } catch (e) {
      return refused(e?.name === "AbortError" ? "the gateway did not answer within 20s" : String((e && e.message) || e));
    }
    if (!res.ok) return refused(`HTTP ${res.status}`);
    const accepted = await res.json().catch(() => ({}));
    if (!accepted.run_id) return refused("the gateway returned no run id");
    // Only now is the card's own record moved: a replacement that could not be posted leaves the card exactly as
    // the sweep found it, so the write-off below still has its evidence.
    j.sessionReplaced = {
      from,
      to,
      why: String(why || `run ${runId || "(unknown)"} ended ${LOST_SESSION_CODE}`),
      runId: runId ? String(runId) : null,
      at: new Date().toISOString(),
    };
    // THE SESSION THIS CARD IS LEAVING KEEPS ITS SPEND (queue row 1331): the next turn runs on `to`, and the figure
    // the old session's own record carries must not be erased by the change. Written before the move, from the stats
    // the card already holds.
    this.recordSessionSpend(j);
    j.sessionId = to;
    j.unknownAnswers = null;
    j.unclaimedAnswers = null;
    // The backstops the OLD run took with it: this card is about to be watched again, and a stale poller, stats
    // clock or wall-clock cap would double every read and then kill the new run on the old one's budget.
    clearTimeout(j.timer);
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    // The old run's stream is de-subscribed the way a settle does it. `reattached` is set so the sweep cannot
    // start a SECOND subscription beside the one `armAcceptedRun` opens for the new run.
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    j.following = false;
    j.lastSeq = null;
    j.streamOpen = false;
    j.reattached = true;
    this.push(j, {
      kind: "dim",
      text:
        `⇢ session replaced — the gateway answered ${LOST_SESSION_CODE} for session ${from} (${j.sessionReplaced.why}), ` +
        `and a fenced session never claims another run; this turn continues on a NEW session ${to} instead of being written off` +
        (runId ? `; run ${runId} is left where it is` : ""),
    });
    this.onLog(`run ${j.id}: session ${from} replaced with ${to} — the gateway answered ${LOST_SESSION_CODE} for run ${runId || "(none)"}`);
    const armed = await this.armAcceptedRun(j, accepted, { sessionId: to, cwd: j.cwd, continuing: true });
    this.schedulePersist();
    return armed;
  }

  // The write-off for a run the gateway admitted and never claimed, for a card that cannot re-post its request (a
  // restored card) — `replaceLostSession()` handles every other one. The card takes the gateway's own word for it —
  // `unknown_execution` — because that is what the next repair turn keys on to open a new session, and because it
  // is what the two runs measured on this board ended on. The run is deliberately NOT stopped: it sits `queued` in
  // the gateway and holds nothing, and a stop on it is answered 409 and reads as a success it is not
  // (docs/research/assistant-session-fence.md).
  writeOffUnclaimedRun(j, { answers = [], why = "" } = {}) {
    if (!j || !isLiveJobStatus(j.status)) return false;
    const seen = answers.map((a) => `${a.runStatus} at ${new Date(a.at).toISOString()}`).join(" · ");
    this.terminate(j, "gateway", { detail: "the gateway admitted this run and never claimed it" });
    j.status = "failed";
    j.error = LOST_SESSION_CODE;
    j.endedAt = new Date().toISOString();
    j.approval = null;
    if (j.question) this.closeQuestion(j, { why: "cancelled" });
    // Nothing to hear from a run that was never started, and the re-attach chip would promise an answer that cannot
    // come: this card is settled, not stranded.
    j.unclaimedAnswers = null;
    this.flushText(j);
    j.streaming = false;
    j.inflight = [];
    clearTimeout(j.timer);
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.push(j, {
      kind: "result",
      text: `the gateway admitted run ${j.runId} but never claimed it (queued with no execution generation) — this session is fenced, so the turn cannot start; a retry opens a new session`,
    });
    this.onLog(`run ${j.id}: run ${j.runId} queued with no execution generation — written off on ${why} (answers: ${seen})`);
    this.finalise(j);
    this.emit(j);
    this.schedulePersist();
    return true;
  }

  // The write-off, through the path a 404 takes: markInterruptedByRestart records the gateway as what ended the
  // turn, sets `runGone`, stops the clocks, finalises and emits — so the card carries the same wording a 404
  // gives it, and the re-attach chip is not offered for a run that cannot be re-attached to. What a 404 never
  // needed is the evidence: an `unknown` answer is a word the gateway chose, not a record that is missing, so the
  // journal names every answer and when it came.
  writeOffUnknownRun(j, { answers = [], why = "" } = {}) {
    const seen = answers
      .map((a) => `${a.runStatus || `HTTP ${a.http}`} at ${new Date(a.at).toISOString()}`)
      .join(" · ");
    const wrote = this.markInterruptedByRestart(j, {
      by: "gateway",
      detail: "the gateway answered unknown for this run and never described it again",
      gone: true,
    });
    if (wrote) {
      this.onLog(`run ${j.id}: the gateway answered unknown for run ${j.runId} — written off on ${why} (answers: ${seen})`);
    }
    return wrote;
  }

  // One terminal status, taken exactly once, for a run this panel can no longer watch. The restart is
  // recorded as the termination, so the notice says who ended it instead of guessing from a status word,
  // and a run that already settled is never rewritten.
  markInterruptedByRestart(j, { by = "gateway", detail = "", gone = false, reason = null } = {}) {
    if (!j) return false;
    // The three states this may write off: a card this panel was watching (running/starting) and a card a restart
    // left UNKNOWN (queue row 1207) - the latter only when the gateway itself answered, which is the caller's
    // evidence to give, not this function's to assume.
    if (j.status !== "running" && j.status !== "starting" && j.status !== UNKNOWN_JOB_STATUS) return false;
    this.terminate(j, by, { detail: detail || undefined });
    j.status = "interrupted";
    // The ask is over (its answer was no answer at all), so the card is no longer waiting for one. It is NOT
    // marked reconciled: a later pass may still get an answer out of the gateway, and re-attaching is the better
    // ending for a run that turns out to be alive.
    j.awaitingGateway = false;
    // A park on an unserved profile was a hold on a LIVE card; this verdict ends it (queue row 1030).
    j.profileHold = null;
    j.endedAt = j.endedAt || lastSeenIso(j);
    // The sentence is the caller's when it has one, because a card that could not be answered deserves to say how
    // hard the panel tried and that it has no boot to quote; the measured restart wording is the default.
    j.error = reason || `the ${by} restarted while this was running${j.runId ? ` (run ${j.runId})` : ""}`;
    // `gone` is for the callers whose own probe PROVED the gateway has no record of the run (a 404 while the panel
    // was up). An interruption this panel caused itself — its own restart, or the gateway being replaced — knows no
    // such thing: the run may well still be there, so the chip stays available and the boot reconcile answers for it.
    j.runGone = Boolean(gone) || Boolean(j.runGone);
    // A RUN THE GATEWAY HAS NO RECORD OF HOLDS NO TREE (queue row 1265). Only the `gone` callers release it: an
    // interruption this panel caused itself knows no such thing about the run, and the ledger keeps holding until the
    // boot reconcile or the sweep gets a real answer.
    if (gone) this.releaseRunHold(j.runId, `the gateway has no record of run ${j.runId}`);
    // The text the turn had already streamed is part of the record: flush the growing paragraph into a line before
    // the clock stops, or the last words before the process died are lost with the stream (queue row KEY-741984).
    this.flushText(j);
    this.closeReasoning(j);
    j.streaming = false;
    j.inflight = [];
    this.push(j, { kind: "result", text: `${j.error} — this panel has no stream for it any more` });
    clearTimeout(j.timer);
    j.timer = null;
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.finalise(j);
    this.emit(j);
    this.onLog(`run ${j.id} interrupted by a ${by} restart (${j.runId || "no run id"})`);
    return true;
  }

  // ---- the stop a card that is given up on still owes the gateway -------------------------------
  // A run lives in the gateway. Marking its card interrupted is a change to THIS PANEL'S store and nothing
  // else: the gateway goes on executing the turn for a client that is gone. Measured on this box — nine of
  // them, holding every concurrency slot, their `session_turn_leases` never cleared, so no new run could be
  // accepted until the gateway was restarted by hand. Every path that marks a run interrupted therefore asks
  // for a stop too, and every ask is journalled with its answer.
  //
  // 404 and 409 are SUCCESS here, not failure: a run the gateway has no record of, or one already ending, is
  // the state this is trying to reach. Nothing in here throws — an interrupt that could not reach the gateway
  // is still an interrupt, and a failed stop must never cost the reader the verdict.
  async stopRunAtGateway(j, { reason = "" } = {}) {
    const runId = j?.runId ? String(j.runId) : null;
    const entry = { at: new Date().toISOString(), jobId: j?.id ?? null, thread: j?.thread ?? null, runId, reason: String(reason || "").slice(0, 200), status: null, ok: false, already: false, error: null };
    // Nothing was ever submitted, so there is nothing under this card to stop — and nothing to journal either:
    // a line saying a stop was "sent" when no request went out would be the same kind of lie this replaces.
    if (!runId) return { ...entry, ok: true, skipped: true, error: "this turn has no run id, so there is nothing in the gateway to stop" };
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      let res;
      try {
        res = await fetch(`${this.doorFor(j).url}/v1/runs/${encodeURIComponent(runId)}/stop`, { method: "POST", headers: this.headersFor(j), signal: ctrl.signal });
      } finally {
        clearTimeout(t);
      }
      entry.status = res.status;
      if (res.status === 404) {
        entry.ok = true;
        entry.already = true;
      } else if (res.status === 409) {
        // Not every 409 is "already gone". The gateway answers 409 `unknown_execution` when the SESSION is fenced by
        // an admission an earlier owner never settled — a refusal that leaves the run exactly where it was. The
        // journal used to call that "already gone", the one answer a reader must not be given: the turn was not
        // ending, it never started. Read the body; an unexplained 409 keeps the old meaning.
        const body = await res.json().catch(() => null);
        const code = String(body?.error?.code || body?.error?.message || body?.code || "").trim();
        if (code === "unknown_execution") {
          entry.fence = true;
          entry.error = "this session is fenced by an unknown admission (unknown_execution) — a stop cannot clear it; resolve the fence first (Reset assistant)";
        } else {
          entry.ok = true;
          entry.already = true;
        }
      } else if (res.ok) {
        entry.ok = true;
      } else {
        entry.error = `the gateway answered HTTP ${res.status} to the stop`;
      }
    } catch (e) {
      entry.error = `could not reach the gateway to stop run ${runId}: ${String((e && e.message) || e)}`;
    }
    return this.journalStop(entry);
  }

  // One line per ask, in the store's own journal and in the panel's log. Shaped like the attempts the caller
  // gets back, so a test reads the same thing the log says.
  journalStop(entry) {
    this.stopAttempts.push(entry);
    if (this.stopAttempts.length > 200) this.stopAttempts.splice(0, this.stopAttempts.length - 200);
    const how = entry.already ? `HTTP ${entry.status} — already gone` : entry.ok ? `HTTP ${entry.status}` : entry.error || "failed";
    this.onLog(`run ${entry.jobId || "?"}${entry.runId ? ` (${entry.runId})` : ""}: stop ${entry.ok ? "sent" : "FAILED"} — ${how}${entry.reason ? ` [${entry.reason}]` : ""}`);
    return entry;
  }

  // Every card in `list` gets one stop. Sequential on purpose: the point is that each run's answer is its own
  // line in the journal, not that ten stops are ten milliseconds faster.
  async stopInterruptedRuns(list = [], { reason = "" } = {}) {
    const out = [];
    for (const j of list || []) {
      if (!j) continue;
      // EVERY PATH THAT LOSES A RUN SAVES ITS FILES (queue row 899): the boot sweep, a gateway restart and the
      // orphan sweep all settle their cards here, so one salvage in this loop covers them all. Before the stop, so
      // an unreachable gateway never costs the tree its commit.
      try {
        await this.salvageRun(j, { reason: reason || "the run was lost" });
      } catch (e) {
        this.onLog(`run ${j.id}: the salvage commit could not be written (${String((e && e.message) || e)})`);
      }
      out.push(await this.stopRunAtGateway(j, { reason }));
    }
    return out;
  }

  // Does the run this card points at belong to a gateway process that is no longer running? A run id is held
  // in one process's memory, so a card stamped with another process than the one `gateway_state.json` names
  // now is a run the current gateway cannot be executing.
  runPredatesGateway(j, identity = null) {
    if (!j?.runId) return false;
    const now = identity || gatewayIdentity();
    if (!now?.pid) return false; // nothing to compare against is not evidence of anything
    const stampedPid = Number(j.gatewayPid) || null;
    if (stampedPid) return stampedPid !== Number(now.pid) || String(j.gatewayStart ?? "") !== String(now.startTime ?? "");
    // A card from before the stamp existed. Compare the run's own start with the gateway's, and only when the
    // gateway's fingerprint IS a wall clock: Windows records centiseconds since the epoch, while Linux records
    // clock ticks since boot, which is not one — there the answer is "cannot tell", never "predates".
    const startMs = gatewayStartMs(now);
    const runMs = Date.parse(String(j.startedAt || ""));
    if (startMs === null || !Number.isFinite(runMs)) return false;
    return runMs < startMs;
  }

  // The boot sweep: the panel came back, and some of what it inherited as "going" belongs to a gateway that is
  // no longer the one answering. Those runs hold nothing the gateway will ever release for a client nobody
  // writes to any more, so ask for a stop on each — 404/409 tolerated, journalled like every other ask.
  // A card the boot reconcile RE-ATTACHED is `running` again and is never touched: it is live work.
  async stopStaleRuns({ identity = null, limit = 50 } = {}) {
    const now = identity || gatewayIdentity();
    const stale = [...this.jobs.values()]
      .filter((j) => j.restoredLive && j.runId && !isLiveJobStatus(j.status))
      .filter((j) => j.runGone === true || this.runPredatesGateway(j, now))
      .slice(0, Math.max(1, Number(limit) || 50));
    if (!stale.length) return [];
    const out = await this.stopInterruptedRuns(stale, { reason: "the panel came back and this run belongs to an earlier gateway" });
    for (const j of stale) delete j.restoredLive; // once per boot, not once per pass
    this.schedulePersist();
    return out;
  }

  // Is this thread — or the tree it works in — already busy? Every path that would POST a run into a worker asks this
  // first, because a reply is not a steer: the Runs API takes it as a NEW run on the thread and the gateway only
  // decides afterwards which one holds the session. Measured on this board: two TO lines to one thread took its
  // worktree from one live run to three, all editing the same files.
  //
  // "Busy" is a run that is going (running/starting). An `interrupted` card is NOT busy — that is a card whose stream
  // this panel lost, and picking it up is the whole point of the not-running pill. A run parked on a question or an
  // approval is not going either: answering it is how it gets to finish, so it must stay answerable.
  //
  // The answer names who holds it, so a refusal can say which run and where instead of "busy".
  busyFor(thread, { exceptId = null } = {}) {
    const t = String(thread || "");
    const live = [...this.jobs.values()].filter(
      (j) => isLiveJobStatus(j.status) && j.id !== exceptId,
    );
    const brief = (j) => ({ id: j.id, thread: j.thread, status: j.status, prompt: String(j.prompt || "").slice(0, 120) });
    const onThread = live.filter((j) => j.thread === t);
    if (onThread.length) return { held: true, where: "thread", thread: t, tree: null, by: onThread.map(brief) };
    const first = this.firstOfThread(t);
    const tree = treeOfJob(first);
    if (!tree) return { held: false, where: null, thread: t, tree: null, by: [] };
    const inTree = live.filter((j) => j.thread !== t && treeOfJob(j) === tree);
    if (inTree.length) {
      const where = jobTreePath(first) || first.worktreePath || first.cwd || null;
      return { held: true, where: "tree", thread: t, tree: where, by: inTree.map(brief) };
    }
    return { held: false, where: null, thread: t, tree: jobTreePath(first) || first.worktreePath || first.cwd || null, by: [] };
  }

  // A proven-gone run, settled by whichever request learned it. `markRunGone` only accepts an already-interrupted
  // card, and a steer's 404 starts from `running`, so a live card goes through `markInterruptedByRestart` — the same
  // path the orphan sweep takes. ONE helper for both callers, so the sweep and the steer route cannot settle the
  // same fact two different ways.
  settleGoneRun(j, { detail = "" } = {}) {
    if (!j) return false;
    if (j.status === "interrupted") return this.markRunGone(j);
    // An unresolved card takes the same answer: the gateway has proved it has no record of the run, which is the
    // verdict the third state was waiting for (queue row 1207).
    if (j.status === UNKNOWN_JOB_STATUS) return this.markRunGone(j);
    if (j.status === "running" || j.status === "starting") {
      return this.markInterruptedByRestart(j, { by: "gateway", detail, gone: true });
    }
    return false;
  }

  // Runs that stopped reporting while this panel is still up. Called from the server's watchdog. Returns
  // the runs it gave a terminal status to, which the caller wakes the assistant about — once.
  async sweepOrphanedRuns(now = Date.now()) {
    const watching = this.runningJobs().filter((j) => j.runId);
    // AND THE CARDS NOBODY HAS ANSWERED FOR (queue row 1207): the boot reconcile asks once, and when the gateway
    // was not up yet (or was mid-restart) that one pass left the card `unknown` with its question still owed. This
    // is the pass that asks again - it is the only clock the panel has - and it costs nothing while the gateway is
    // down, because the `probe({fresh:true})` below returns before any card is touched.
    const owed = [...this.jobs.values()].filter(
      (j) => j && j.runId && j.status === UNKNOWN_JOB_STATUS && !j.runGone,
    );
    const list = [...watching, ...owed.filter((j) => !watching.includes(j))];
    if (!list.length) return [];
    // Only judge a run once the gateway itself answers: while it is down there is nothing to ask, and a
    // restart in flight must not be read as a lost run.
    const t = await this.probe({ fresh: true });
    if (!t.reachable) return [];
    const lost = [];
    // Cards settled on a `queued`-with-no-generation answer. Kept apart from `lost` because `lost` is what the caller
    // wakes the assistant about as a gateway restart, and nothing here was interrupted by a restart: the run was
    // never started at all.
    const wedged = [];
    // THE SERVED SET IS THE HOLD'S OWN CLOCK (queue row 1030): one read per pass, taken only when a card is parked on a
    // profile. A profile back in `served_profiles` releases its runs here, and a profile still missing parks them
    // again without a request - there is nothing to ask a prefix that is not served.
    let servedNow = null;
    const servedList = () => {
      if (servedNow === null) {
        try {
          servedNow = servedProfiles();
        } catch {
          servedNow = [];
        }
      }
      return servedNow;
    };
    for (const j of list) {
      if (j.profileHold) {
        if (servedList().includes(j.profileHold.value)) this.releaseProfileHold(j);
        else continue;
      }
      // An unresolved card: the same decision the boot reconcile takes, asked again here. `unknown-run` and `gone`
      // are both an answered question, and both leave a settled card the caller must be woken about.
      if (j.status === UNKNOWN_JOB_STATUS) {
        const { action } = await this.settleRestoredRun(j);
        if (action === "interrupted" || action === "gone" || action === "unknown-run") lost.push(j);
        continue;
      }
      // A card a restart left waiting for an answer is settled through the boot reconcile's own decision, so a
      // gateway that was unreachable then cannot leave it claiming to be live forever: the next tick asks again.
      if (j.awaitingGateway) {
        const { action } = await this.settleRestoredRun(j);
        if (action === "interrupted" || action === "gone" || action === "unknown-run") lost.push(j);
        continue;
      }
      const p = await this.runProbe(j);
      // The prefix refused: this card is parked on its profile and stays live. Not `lost` - nothing was learned about
      // the run, and a park is the opposite of the write-off this sweep exists to make.
      if (p.profileUnserved) {
        this.parkOnProfile(j, p.profileUnserved, { now });
        continue;
      }
      if (p.known === false) {
        if (this.settleGoneRun(j, { detail: "the gateway restarted and no longer has this run" })) lost.push(j);
        continue;
      }
      if (p.known === true && p.run) {
        const said = String(p.run.status || "");
        if (TERMINAL_RUN.has(said)) {
          // The run's own result decides the card, and any unknown answer this probe collected was a run still
          // starting (a card that answered unknown once and then completed is a turn that finished normally).
          j.unknownAnswers = null;
          // A card still held `running` on a run the gateway has already ended is a zombie: it reads LIVE on the
          // board and refuses every send to its thread (`busyFor`). This sweep is the reconciliation pass — the
          // run's own status settles it here, on this tick, with the reason journalled beside the run id so it
          // cannot be read as a restart's write-off.
          const why = `the gateway had already ended it (${said}) while this panel still held the card open`;
          this.onLog(`run ${j.id}: the gateway had already ended run ${j.runId} (${said}) — settling the card on the run's own status`);
          this.adoptRun(j, p.run, { why });
          continue;
        }
        // `unknown` is the gateway declining to describe the run, not a live status: leaving it to the
        // re-attach below is what kept a card `running` for 48 minutes while every sweep was told nobody there
        // had the run. Count the answer, and write the card off once the answers are evidence.
        if (said === UNKNOWN_RUN_STATUS) {
          const verdict = this.noteUnknownAnswer(j, p, now);
          if (verdict.gone && this.writeOffUnknownRun(j, { answers: verdict.answers, why: verdict.why })) lost.push(j);
          continue;
        }
        // `queued` with no execution generation is the fence's own shape: the gateway admitted the run and will never
        // claim it, because a session whose head admission it lost refuses to advance its FIFO. Nothing ran, so the
        // TURN IS NOT LOST: the card replaces the session and re-posts the same request once (see
        // `replaceLostSession`), which is the repair a reader would make by hand. Only a card that cannot re-post —
        // a restored card with no request, or one that already replaced its session — is written off, the way an
        // `unknown` run is, keeping the gateway's word (`unknown_execution`) for the next repair turn to key on.
        if (said === "queued" && p.run.execution_generation == null) {
          const verdict = this.noteUnclaimedRun(j, p, now);
          if (!verdict.gone) continue;
          const resumed = await this.replaceLostSession(j, {
            why: `run ${j.runId} was queued with no execution generation (${verdict.why})`,
            runId: j.runId,
          });
          if (resumed) continue;
          if (this.writeOffUnclaimedRun(j, { answers: verdict.answers, why: verdict.why })) wedged.push(j);
          continue;
        }
        // Anything else the gateway calls this run is live — forget the unknown answers, or one answer taken
        // while the run was starting would sit on the card and count towards a later silence.
        if (j.unknownAnswers) j.unknownAnswers = null;
        // Same for a card that was only queued for a moment: the run has moved on, so the fence is not there.
        if (j.unclaimedAnswers) j.unclaimedAnswers = null;
        // Still running in the gateway, but this panel lost the stream: re-attach rather than writing the
        // turn off, once.
        if (j.streamOpen === false && !j.reattached) {
          j.reattached = true;
          this.onLog(`run ${j.id}: the gateway still has this run and the stream was lost — re-attaching`);
          void this.follow(j);
        }
      }
    }
    if (lost.length) {
      // The verdict is the panel's; the run is the gateway's. A card marked interrupted while the gateway still
      // executes the turn holds a concurrency slot and a `session_turn_lease` nobody is left to release — so the
      // gateway is told, once per run, before this sweep returns. A 404 here is the normal answer (the gateway
      // has no record of it) and is tolerated.
      await this.stopInterruptedRuns(lost, { reason: "the gateway restarted and this run is no longer reporting" });
      await Promise.all(lost.map((j) => this.measureTree(j).catch(() => {})));
      this.schedulePersist();
    }
    // A wedged card owes the gateway NO stop — its run was never claimed, so there is nothing executing to release —
    // but it does owe the same tree measurement every other settled card gets, so the notice can say where the work
    // stands. Not returned: the caller's wake is worded for a restart, and this was not one.
    if (wedged.length) {
      await Promise.all(wedged.map((j) => this.measureTree(j).catch(() => {})));
      this.schedulePersist();
    }
    return lost;
  }

  // ---- the salvage commit ----------------------------------------------------------------------
  //
  // A STOPPED RUN'S FILES ARE SAVED, NOT LOST (queue row 899). Measured 2026-12-03: a worker was reaped mid-edit
  // and its tree kept twelve uncommitted files on a branch with no commits. Every gate then read that tree as one
  // of two finished things - a SPAWN IN refused it as "already finished" (NO COMMITS) and a fresh cut refused it as
  // unfit (dirty) - so the work could be neither continued nor replaced. The panel is the party that ended the run,
  // so the panel settles the tree: the files the run LEFT are committed on the tree's own branch with a message that
  // names the row and the run.
  //
  // The message is the identity a reader (and a later worker's brief) can act on: `wip: row <id> salvaged from run
  // <run>`. `queueRow` is stamped by the cut; a card with no row says only the run.
  //
  // A tree that is already clean, a run with no tree, and the READER'S OWN CHECKOUT are all left alone: the panel
  // does not commit another person's working directory, and `baseCheckout` is exactly that flag on the card.
  salvageMessageFor(j) {
    const row = Number(j?.queueRow) > 0 ? Number(j.queueRow) : null;
    const run = String(j?.runId || j?.id || "").trim() || "an unnamed run";
    return row ? `wip: row ${row} salvaged from run ${run}` : `wip: salvaged from run ${run}`;
  }

  /**
   * Commit whatever a stopped run left in its tree. Returns `{ok, skipped?, committed?, sha?, message?, files?, why?}`.
   * Never throws: salvage is a courtesy the settle owes the tree, and a git that will not answer must not cost the
   * reader the reap verdict (lib/jobs.js `gitOut` answers null instead of throwing, and every failure is journalled).
   */
  async salvageRun(j, { reason = "" } = {}) {
    if (!j) return { ok: false, skipped: true, why: "there is no card to salvage from" };
    const tree = String(jobTreePath(j) || "").trim();
    if (!tree) return { ok: false, skipped: true, why: "the run recorded no tree" };
    if (j.assistant === true || j.baseCheckout === true) {
      return { ok: true, skipped: true, why: "the reader's own checkout is not this panel's to commit" };
    }
    // THE PANEL COMMITS IN ITS OWN TREES ONLY. Every cut stands under `<repo>/.worktrees/<name>`, so a run whose
    // directory is anything else - the project's checkout after a restart that lost `baseCheckout`, a `SPAWN IN` to
    // a tree the panel never cut - is left exactly as it is. The salvage is a safety net for the panel's own trees,
    // never a licence to commit somebody else's working directory.
    if (!worktreeRootIn(tree)) return { ok: true, skipped: true, why: `${tree} is not a tree this panel cut` };
    const dirty = await gitOut(tree, ["status", "--porcelain"]);
    if (dirty === null) return { ok: false, skipped: true, why: `${tree} is not a git checkout this panel can read` };
    if (!dirty) return { ok: true, skipped: true, why: "the tree is already clean" };
    const message = this.salvageMessageFor(j);
    if ((await gitOut(tree, ["add", "-A"])) === null) return { ok: false, why: `git add failed in ${tree}` };
    const staged = await gitOut(tree, ["diff", "--cached", "--name-only"]);
    if (!staged) return { ok: true, skipped: true, why: "there was nothing staged to save" };
    // `--no-verify`: a salvage runs while a settle is in flight, and the repo's hooks are a landing's gates, not a
    // dead worker's. The commit is `wip:` by design - it is not a candidate for a clean history.
    if ((await gitOut(tree, ["commit", "--no-verify", "-m", message])) === null) {
      return { ok: false, why: `git commit failed in ${tree}` };
    }
    const sha = await gitOut(tree, ["rev-parse", "HEAD"]);
    const files = staged.split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean);
    const salvage = { at: new Date().toISOString(), sha: String(sha || "").trim() || null, message, files: files.length, reason: String(reason || "") };
    j.salvage = salvage;
    this.onLog(`run ${j.id}: salvaged ${files.length} file${files.length === 1 ? "" : "s"} in ${tree} as ${salvage.sha ? salvage.sha.slice(0, 10) : "a commit"} (${message})`);
    return { ok: true, committed: true, ...salvage };
  }

  // ---- the reader's stop: POST /api/jobs/stop ------------------------------------------------------
  // THE ENDPOINT THE BOARD WAS MISSING. `POST /api/jobs/cancel` is a REQUEST to the gateway and answers a bare
  // boolean: an unknown id and a settled one both read `{ok:false}`, and a run the gateway has forgotten (its stop
  // answers 404) kept its row `running` until the wall-clock cap while nothing was executing it. Measured on this
  // board 2026-12-07: a run whose approval had been rebuilt from its pending control, then answered from the panel
  // (`approval answered from the panel: once`), with /api/approvals empty and the run still waiting - and no stop
  // route at all for the reader to end it with.
  //
  // This is the honest verb. It names the id, ends the card HERE whether or not the gateway answers, saves the
  // run's files first (the same salvage a reap writes), withdraws any approval or question the card was holding,
  // and reports what happened to the tree. Four answers, one fact each:
  //   400 blank_id        the body named no id
  //   404 unknown_job     no card on this board has that id
  //   409 already_settled the card is already over; nothing was sent anywhere
  //   200                 the card is cancelled, with the gateway's own answer and the tree's state
  //
  // RELEASE IS NOT DELETE. The tree this run stood in stops being HELD: the card is no longer live, so
  // `liveJobsInTree` - and every gate that reads it, lib/worktrees.js `jobHoldingTree` included - no longer sees a
  // run in it. The panel's only remover stays lib/worktrees.js `releaseWorktree`, which demands landing evidence
  // and the reader's own switch; a stop that deleted a branch would be the worst thing an emergency control could do.
  async endRun(id, { by = "reader", why = "" } = {}) {
    const key = String(id ?? "").trim();
    if (!key) return { ok: false, code: "blank_id", error: "a stop needs the run's id" };
    const j = this.jobs.get(key);
    if (!j) return { ok: false, code: "unknown_job", id: key, error: `no run with id ${key} on this board` };
    const tree = treeOfJob(j);
    const treeName = tree ? String(tree).replace(/\/+$/, "").split("/").pop() : String(j.branch || j.thread || "");
    // An UNRESOLVED card is the reader's to stop too (queue row 1207): it holds no tree and no run of its own, and a
    // card nobody can answer for must not become a card nobody can end. The stop is the same stop - the gateway is
    // asked, its 404 is tolerated, the files are salvaged - and the card settles `cancelled` rather than sitting
    // unresolved for ever.
    if (!isLiveJobStatus(j.status) && j.status !== UNKNOWN_JOB_STATUS) {
      return {
        ok: false,
        code: "already_settled",
        id: String(j.id),
        status: String(j.status),
        endedAt: j.endedAt || null,
        tree,
        treeName,
        error: `run ${j.id} has already settled as ${j.status}${j.endedAt ? ` at ${j.endedAt}` : ""} - there is nothing left to stop`,
        card: this.summary(j),
      };
    }
    const reason = `stopped from the board${why ? `: ${String(why).slice(0, 200)}` : ""}`;
    // WHO ended it, recorded before anything goes out: a terminal event that lands late must not re-attribute it.
    this.terminate(j, by, { detail: reason });
    // A HELD TURN has no run to stop: the 429 hold loop re-sends until `cancelRequested` is read (lib/jobs/post-run.js),
    // so a stop that only settled the card would be followed by another attempt.
    if (j.status === "waiting" || j.status === "starting") j.cancelRequested = true;
    // The gateway is asked once, and its answer is the response's own `stop`. 404/409 there is success - that is
    // the state this is reaching for - and it is exactly the state that used to leave the row running.
    const stop = await this.stopRunAtGateway(j, { reason });
    // THE FILES FIRST, before the card is written: the same rule a reap follows (queue row 899).
    const salvage = await this.salvageRun(j, { reason }).catch((e) => ({ ok: false, why: String((e && e.message) || e) }));
    // A park cannot outlive the run it was holding.
    if (j.approval) {
      this.reportApproval(j, "expired", { why: "the run was stopped" });
      this.retireRegisteredApproval(j, j.approval, { choice: "deny", why: "the run was stopped" });
      j.approval = null;
    }
    if (j.question) this.closeQuestion(j, { why: "the run was stopped" });
    j.status = "cancelled";
    j.error = "";
    // THE READER'S STOP RELEASES THE LEDGER ENTRY TOO (queue row 1265): this path ends the card without a settle, so
    // without this line a stopped run's tree would stay held until the next boot sweep.
    this.releaseRunHold(j.runId, "the run was stopped from the panel");
    j.stopped = {
      at: new Date().toISOString(),
      by: String(by || "reader"),
      why: String(why || ""),
      order: stop?.status ?? null,
      already: Boolean(stop?.already),
      salvage: salvage?.committed ? salvage.sha : null,
    };
    j.awaitingGateway = false;
    j.endedAt = j.endedAt || j.stopped.at;
    this.push(j, { kind: "dim", text: `⏹ ${reason}${treeName ? ` - ${treeName} is released from this run` : ""}` });
    clearTimeout(j.timer);
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.finalise(j);
    const released = this.releaseTree(j);
    this.emit(j);
    this.schedulePersist();
    const where = released.freed ? `; ${tree} released` : `; ${tree} still held by ${released.heldBy.join(", ")}`;
    this.onLog(`run ${j.id}: ${reason}${j.runId ? ` (${j.runId})` : ""}; stop answered ${stop?.status ?? "nothing"}${tree ? where : ""}`);
    return { ok: true, id: String(j.id), status: "cancelled", tree, treeName, stop, salvage: salvage || null, released, card: this.summary(j) };
  }

  // What "release its worktree" means here: the tree stops being held by THIS run. It never deletes (see the note
  // above) and it never touches the reader's lock (lib/locks.js). The answer names any run still standing in the
  // tree, so a caller can be told the tree is free or who else is in it.
  releaseTree(j) {
    const tree = treeOfJob(j || {});
    if (!tree) return { tree: "", treePath: "", treeName: "", freed: true, heldBy: [] };
    const heldBy = liveJobsInTree([...this.jobs.values()], tree, { exceptId: j.id }).map((x) => String(x.id || "?"));
    const released = { tree, treePath: tree, treeName: String(tree).replace(/\/+$/, "").split("/").pop(), freed: heldBy.length === 0, heldBy };
    j.released = { ...released, at: new Date().toISOString() };
    return released;
  }

  // ---- the unattached card's archive -----------------------------------------------------------------
  // The card "Unattached agents" holds the conversations nothing claims: no owner recorded, or an owner whose tree was
  // RELEASED (deleted, renamed away, swept with its branch). A released card is finished work, and nothing ever took
  // it off the list, so the card grew a graveyard - the reader's own report on 2026-12-30 named two rows there: one
  // NOT-RUNNING stranded by a panel restart, and one COMPLETE whose worktree had been released.
  //
  // TWO FIELDS, BOTH DERIVED, BOTH ON THE SUMMARY:
  //   releasedAt   the instant the card's LAST turn ended, for a finished turn whose CUT TREE is gone. The page draws
  //                those cards as the collapsed `released` group, so the group is a fact the store measured rather
  //                than a conclusion the page drew from a tree list that may still be arriving.
  //   archivedAt   the same fact once that turn ended more than `archiveUnattachedDays` days ago: the card leaves the
  //                list, behind the page's "show archived" toggle. The RECORD is kept and so is the transcript - the
  //                page stops drawing it, which is the whole difference between an archive and a delete.
  //
  // THE RULES THAT ARE NOT NEGOTIABLE, each read against the reader's own case:
  //   1. A TREE THAT EXISTS WINS. One `stat` on the tree the record names, and a living tree means the card is that
  //      tree's or its row's - never the archive's, whatever its age. This is why the answer is computed HERE and not
  //      from the page's tree list: a list is a scan, and a scan can lag a tree by a whole cycle.
  //   2. ONLY A CUT TREE CAN BE RELEASED. The record has to name a `.worktrees/<name>` tree the panel cut (or the
  //      worktree path a spawn recorded) for "released" to mean anything. A turn run in the project's own checkout
  //      names no cut tree, and its card lives on that checkout's row - archiving it would take an agent off a row
  //      nobody released. Such a record is left open rather than guessed at.
  //   3. A STRANDED TURN IS NEVER ARCHIVED BY AGE. A turn that never finished (an interrupted run, a panel restarted
  //      under it) has no end to be old: it stays in the open group until a person attaches it or drops it.
  //   4. A LIVE TURN CLEARS BOTH. A thread running again is nobody's archive entry, so a card that came back to life
  //      comes back to the list on the same sweep.
  //
  // The sweep is a read of the records plus one stat each, and it writes only when a stamp actually changed: a panel
  // with nothing to do costs a handful of stats a minute.
  archiveDays() {
    const raw = this.config?.archiveUnattachedDays;
    if (raw === null || raw === undefined || raw === "") return ARCHIVE_DAYS_DEFAULT;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return ARCHIVE_DAYS_DEFAULT;
    return n;
  }

  sweepUnattachedArchive({ now = Date.now(), days = this.archiveDays(), exists = existsSync, announce = true } = {}) {
    const threads = new Map();
    for (const j of this.jobs.values()) {
      const key = String(j.thread || j.id || "");
      if (!key) continue;
      const arr = threads.get(key) || [];
      arr.push(j);
      threads.set(key, arr);
    }
    const answer = { threads: threads.size, open: 0, stranded: 0, released: 0, archived: 0, days, changed: 0 };
    let changed = 0;
    const stamp = (j, field, value) => {
      if (value ? j[field] === value : !j[field]) return false;
      if (value) j[field] = value;
      else delete j[field];
      return true;
    };
    for (const [, turns] of threads) {
      // The board assistant's own thread is nobody's unattached agent: its card lives in its float and lib/assistant.js
      // owns its life. Stamping it would archive the panel's own conversation, so it is not even looked at.
      if (turns.some((j) => j.assistant)) {
        answer.open += 1;
        continue;
      }
      turns.sort((a, b) => String(a.startedAt || "").localeCompare(String(b.startedAt || "")) || (a.turn || 0) - (b.turn || 0));
      const latest = turns[turns.length - 1];
      const live = turns.some((j) => isLiveJobStatus(j.status));
      // The strictest read of "no tree claims it": a thread is unclaimed only when it NAMED a cut tree and none of the
      // paths its turns name is on disk any more.
      const named = turns.some((j) => treePathsOf(j).length > 0);
      const claimed = turns.some((j) => treeClaimOf(j, { exists }).claimed);
      const unfinished = turnUnfinished(latest);
      const ended = turnEndedMs(latest);
      const releasedAt = !live && !unfinished && named && !claimed && ended !== null ? new Date(ended).toISOString() : null;
      const overdue = releasedAt !== null && days > 0 && now - ended > days * DAY_MS;
      // The archive time is stamped ONCE, so a re-sweep cannot make an old card look freshly archived.
      const archivedAt = overdue ? turns.find((j) => j.archivedAt)?.archivedAt || new Date(now).toISOString() : null;
      for (const j of turns) {
        if (stamp(j, "releasedAt", releasedAt)) changed += 1;
        if (stamp(j, "archivedAt", archivedAt)) changed += 1;
      }
      if (archivedAt) answer.archived += 1;
      else if (releasedAt) answer.released += 1;
      else if (!live && unfinished) answer.stranded += 1;
      else answer.open += 1;
    }
    answer.changed = changed;
    if (changed) {
      this.schedulePersist();
      if (announce) this.emitJobs();
    }
    return answer;
  }

  // ---- the stranded sweep ------------------------------------------------------------------------
  // A run that has said nothing for the quiet window is QUIET, and a long build looks exactly like this - which is
  // why the chip says so and the reaper waits for the budget. But a run whose CARD is waiting on a person while the
  // gateway holds NO matching control is not quiet: it is STRANDED, and nothing will ever move it. The measured
  // shape (2026-12-07): an approval rebuilt from the run's pending control, answered from the panel, /api/approvals
  // empty, the run still waiting - and the board called it "quiet" for the rest of the hour.
  //
  // The proof is the run's own answer, on this sweep's clock: controlContext reads `pending_controls` and matches it
  // to the card by prompt id, command or question. A matching control means the wait is REAL (quiet, however long);
  // no matching control with the run still saying it is waiting means nothing on the gateway can release it. A run
  // with nothing parked and no waiting status is a long call, not a strand, and is left to the quiet chip and the
  // budget. A read that failed proves nothing and marks nothing.
  //
  // It MARKS ONCE per silence: `j.stranded.since` is the instant the silence started (quietSince), so the 15 s
  // clock never re-marks one run and a run that moves and goes quiet again is a new strand. The alert itself is the
  // assistant's `stranded` rule (lib/assistant.js), fired once from this marker and naming the tree.
  strandedFor(j, now = Date.now()) {
    if (!j || !isLiveJobStatus(j.status)) return null;
    const quiet = this.quietSecondsOf(j, now);
    if (quiet === null || quiet * 1000 < this.strandedMs) return null;
    return { quiet, since: this.quietSince(j) };
  }

  clearStranded(j) {
    if (!j?.stranded) return false;
    j.stranded = null;
    return true;
  }

  async sweepStrandedRuns({ now = Date.now() } = {}) {
    const marked = [];
    for (const j of [...this.jobs.values()]) {
      if (!j.runId || !isLiveJobStatus(j.status)) continue;
      // The assistant's own turn has its own watchdog, and a run the reader already stopped is on its way out.
      if (j.assistant) continue;
      if (j.cancelRequested || j.termination?.by === "reader") continue;
      const strand = this.strandedFor(j, now);
      if (!strand) continue;
      // A silence something else owns: a tool in flight (a build), the gateway's own compaction, or a child still
      // running. Each is a real wait, and each is already what the quiet chip says.
      if ((j.inflight || []).length || this.compactingNow(j, now) || (j.subagents || []).some((s) => s && s.running)) continue;
      // A card already marked for THIS silence is not re-read every 15 s: a strand lasts as long as the person takes
      // to stop it, and one gateway read a minute is enough to notice the control coming back (reconcileApprovals
      // does its own 5 s read only for a card that still holds an approval).
      if (j.stranded?.since === strand.since && now - (Number(j.stranded.checkAt) || 0) < 60_000) continue;
      // The run's own answer, read once per candidate. A card with an approval is asked about the approval; one
      // with a question about the question; one with neither about an approval control the run may be holding for a
      // card this panel has not rebuilt yet (that case is NOT stranded - there is something to adopt).
      const kind = j.question && !j.approval ? "clarify" : "approval";
      const ctx = await this.controlContext(j, kind);
      if (j.stranded?.since === strand.since) j.stranded.checkAt = now; // this read is the one a marked card is answered from
      if (!ctx.read || ctx.gone) continue; // nothing proven, or the orphan sweep owns it
      const runStatus = String(ctx.status || "").toLowerCase();
      if (TERMINAL_RUN.has(runStatus)) continue;
      if (ctx.pending) {
        // The gateway still holds the control this card may answer: a real park, however long.
        if (this.clearStranded(j)) this.emit(j);
        continue;
      }
      const parked = Boolean(j.approval) || Boolean(j.question);
      const waiting = parked || runStatus.startsWith("waiting_for");
      if (!waiting) {
        if (this.clearStranded(j)) this.emit(j);
        continue;
      }
      const since = strand.since;
      if (j.stranded && j.stranded.since === since) continue; // one silence, one mark
      const tree = treeOfJob(j);
      const treeName = tree ? String(tree).replace(/\/+$/, "").split("/").pop() : String(j.branch || j.thread || "");
      const what = j.approval ? "approval" : j.question ? "question" : "control";
      j.stranded = {
        at: new Date(now).toISOString(),
        since,
        quietSeconds: Math.round(strand.quiet),
        windowSeconds: Math.round(this.strandedMs / 1000),
        runStatus: String(ctx.status || ""),
        parked: j.approval ? "approval" : j.question ? "question" : "nothing",
        tree: tree || "",
        treePath: tree || "",
        treeName,
        why: parked
          ? `the card is waiting on an ${what} the gateway no longer holds, so nothing can release it`
          : `the run says ${ctx.status || "it is waiting"} but holds no ${what} this panel can answer`,
      };
      this.push(j, { kind: "dim", text: `⚠ stranded${treeName ? ` in ${treeName}` : ""}: nothing on this run's stream for ${fmtWait(strand.quiet * 1000)} and ${j.stranded.why}` });
      this.onLog(`run ${j.id}: stranded${treeName ? ` in ${treeName}` : ""} - ${j.stranded.why} (${Math.round(strand.quiet)}s quiet, run says ${ctx.status || "?"})`);
      this.emit(j);
      this.schedulePersist();
      marked.push(j);
    }
    return marked;
  }

  // ---- the stall reaper ------------------------------------------------------------------------
  // The assistant's own turn already has a quiet watchdog (lib/assistant.js `supervise()`: four quiet windows, a
  // turn parked on a question exempt). NOTHING reaped a WORKER run: a run whose stream had gone silent kept its
  // row `running` until the wall-clock cap (`jobMaxRuntimeSeconds`, 7200 here), so a #354 run read running for two
  // hours until that cap killed it, and another job read running for 45 minutes with no tree and no events.
  //
  // This reaper is the worker's half of that watchdog, and it rides the SAME 15s clock the orphan sweep does
  // (server.js) - there is no second scheduler. It reaps only when BOTH halves are true: the run's stream has said
  // nothing for `jobStallQuietMinutes` AND the run is older than its own budget (`j.budget`, else
  // `jobStallBudgetSeconds`). One half alone is not a stall: a call can be long and legitimate, and a young run is
  // silent because it has barely started.
  //
  // The waits that are exempt because they are waits a person or a tool owes, not stalls: an open approval, an open
  // question, a tool in flight (a build), and a live child (`j.subagents[].running`). A run the gateway is compacting
  // is exempt too (its silence is the gateway's own summary call), and a run the READER cancelled is never touched -
  // their decision, not the panel's, and it is already on its way to the gateway.
  //
  // The reap goes through the panel's OWN cancel path (`cancel()`, the method POST /api/jobs/cancel reaches), then
  // writes `interrupted` with a reason naming the quiet window and the budget, and journals it.

  // When this run last said anything, in ms: the RUN's own last event (its own timestamp, see workerActiveAt), else
  // the last event this panel heard, else the newest console line it wrote, else when it started. Null when the card
  // carries none of those - nothing to judge.
  //
  // THE RUN'S OWN CLOCK COMES FIRST (queue row 1636). `lastEventAt` is the ARRIVAL of an event, and a re-attach
  // replays the gateway's list, so an arrival stamp says "the panel heard something just now" about work that may be
  // an hour old. Every reader of this clock is asking how long the RUN has been silent - the strand sweep, the reaper,
  // the card's quiet chip - so it is dated by the worker where the worker's own stamp exists. A card that never took
  // an event keeps the old order exactly.
  quietSince(j) {
    const own = Number(j?.workerAt);
    if (Number.isFinite(own) && own > 0) return own;
    const heard = Number(j?.lastEventAt);
    if (Number.isFinite(heard) && heard > 0) return heard;
    const lines = Array.isArray(j?.lines) ? j.lines : [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const at = Number(lines[i]?.at);
      if (Number.isFinite(at) && at > 0) return at;
    }
    const started = Date.parse(j?.startedAt || "");
    return Number.isFinite(started) ? started : null;
  }

  // THE PANEL'S LAST SIGHTING OF THE RUN ITSELF, in ms (queue row 1022): the last event it took off the run's
  // stream, else when the run started. Deliberately NOT `quietSince`: that also counts the panel's own console
  // lines, and the gateway's clock is being compared here against what this panel has SEEN OF THE RUN, not
  // against a line the panel wrote about it.
  sawRunAt(j) {
    const heard = Number(j?.lastEventAt);
    if (Number.isFinite(heard) && heard > 0) return heard;
    const started = Date.parse(j?.startedAt || "");
    return Number.isFinite(started) ? started : 0;
  }

  // THE GATEWAY'S OWN WORD BEFORE A REAP (queue row 1022). Measured 2026-12-07 on run_8f1ba03e92e546a081a8826:
  // the panel restarted, re-attached the card, and the gateway answered 404 on `/v1/runs/<id>/events` for the rest
  // of the run while `GET /v1/runs/<id>` kept answering `running`. The gateway frees a run's event transport five
  // minutes in when no subscriber is attached (`_sweep_orphaned_runs_once`, `_RUN_STREAM_TTL = 300`), and its
  // durable status outlives that transport, so a panel that was down across one sweep tick can never hear the run
  // again. The reaper then measured its own silence and stopped a working agent at 615s.
  //
  // The gateway stamps `updated_at` on EVERY event it publishes (`_make_run_event_callback` -> `_set_run_status`),
  // so an `updated_at` newer than this panel's last sighting is proof the run has said something since, and the
  // panel simply cannot hear it. That run is held, never reaped. A status the panel could not read holds nothing:
  // the guard exists to protect a live run, not to invent a hold out of an unreachable gateway.
  // The hold compares against `sawRunAt`, which only moves when an event arrives, so a run the panel cannot hear
  // is held for as long as the gateway keeps moving it, and becomes reapable once the gateway's clock stops
  // (its `updated_at` then equals what the last refused pass recorded). The wall-clock cap still bounds a runaway.
  async gatewayMovedBy(j, { now = Date.now() } = {}) {
    const saw = this.sawRunAt(j);
    const probe = await this.runProbe(j);
    const read = {
      at: now,
      // THE SAME ANSWER THE REAP'S LIVENESS VERDICT IS BUILT FROM (queue row 1716): `known` and `error` are carried
      // out of the probe so `gatewayLiveness` can tell "the gateway has no record of this run" from "the gateway gave
      // no verdict at all", without a second request.
      runId: String(j?.runId || "") || null,
      reachable: probe.reachable === true,
      known: probe.known ?? null,
      http: Number(probe.status) || null,
      error: String(probe.error || ""),
      status: String(probe.run?.status || "").trim().toLowerCase() || null,
      updatedAt: null,
      lastEvent: probe.run?.last_event ? String(probe.run.last_event) : null,
    };
    const updated = Number(probe.run?.updated_at);
    if (Number.isFinite(updated) && updated > 0) read.updatedAt = Math.round(updated * 1000);
    // One second of slack: the gateway's clock is the same host's, but a status read can land in the same
    // second as the last event it published, and a hold on that ordering would be noise. A card with no sighting
    // at all (no event, no startedAt) holds nothing: there is no clock to compare against.
    const moved = saw > 0 && read.status === "running" && read.updatedAt !== null && read.updatedAt > saw + 1000;
    return { read, moved, saw };
  }

  // The run's own budget, in seconds: the number the card carried (the spawn form's `job-budget`, a queue row's own
  // `budget`, or a SPAWN line's `BUDGET` token - one field by the time it reaches here), else the default for its KIND,
  // else the panel's own number.
  //
  // SIZE BY KIND (queue row 1116): six of the last seven turnover runs were past the 1800s global default, because a
  // turnover row that lands a feature is research plus implementation plus tests plus a PR. So a tree kind carries its
  // own default (lib/run-budget.js RUN_BUDGET_BY_KIND: turnover and research 5400, implementation and review 3600) and
  // `jobStallBudgetSeconds` stays the reader's knob for a card whose kind says nothing. A STATED budget wins over both.
  budgetSecondsFor(j) {
    const own = budgetSeconds(j?.budget);
    if (own !== null) return own;
    return budgetSecondsForKind(this.runKindFor(j), this.stallBudgetSeconds);
  }

  // WHICH KIND OF WORK A RUN IS, for the budget above: the kind the card itself states, else the kind the run's TREE
  // records (written at the cut by `rememberParent`, read by `treeKindFor`), else null. Null is a real answer - a run
  // with no tree and no stated kind keeps the panel's number exactly as every run did before this table existed.
  runKindFor(j) {
    const stated = String(j?.kind || "").trim().toLowerCase();
    if (stated) return stated;
    const tree = jobTreePath(j || {});
    if (!tree || typeof this.treeKindFor !== "function") return null;
    const rec = this.treeKindFor({ tree, branch: j?.branch || null });
    const kind = String(rec?.kind || "").trim().toLowerCase();
    return kind || null;
  }

  quietSecondsOf(j, now = Date.now()) {
    const at = this.quietSince(j);
    return Number.isFinite(at) ? Math.max(0, (now - at) / 1000) : null;
  }

  ageSecondsOf(j, now = Date.now()) {
    const started = Date.parse(j?.startedAt || "");
    return Number.isFinite(started) ? Math.max(0, (now - started) / 1000) : 0;
  }

  // Is the gateway compacting THIS run right now? Its own `hermes.status` frame (kind=compression) is the one thing
  // a turn says while it compacts, and it explains the silence only while it is still the newest thing the run said
  // and is not older than a summary call could plausibly take. A card the panel never heard from is not compacting.
  compactingNow(j, now = Date.now()) {
    const st = j?.lastStatus;
    if (!st || String(st.kind || "") !== "compression") return false;
    const at = Number(st.at) || 0;
    if (!at || now - at > COMPACTION_FRAME_MS) return false;
    // A later delta, tool call or status moved the stream past the frame, so the silence is no longer explained by
    // it. The 1.5s grace covers the ordering of one frame's own fields (consume() stamps lastEventAt, noteStatus()
    // stamps `at` a moment later, or the reverse on a replayed stream).
    const heard = Number(j.lastEventAt) || 0;
    return at >= heard - 1500;
  }

  // Why this live run must not be reaped, or null. Each answer is a wait something else owes: the reader (an
  // approval or a question) or a child (a build the run is waiting on). Compaction is the gateway's own silence.
  reapExempt(j, now = Date.now()) {
    if (!j) return "no card";
    // A RUN PARKED ON AN UNSERVED PROFILE IS NOT QUIET (queue row 1030): every request for it meets the prefix's 404,
    // so the panel can hear nothing until the profile is served again. Reaping it would be the dead run the park exists
    // to prevent; the hold's own release is what lets the clocks move again.
    if (j.profileHold) return `its gateway profile ${j.profileHold.value} is not served`;
    if (j.approval) return "an approval is open";
    if (j.question) return "a question is open";
    // A tool in flight is a BUILD: a 20-minute test run or a compile says nothing on the stream while it works, and
    // the panel's own `inflight` record is the proof that the silence is inside a call.
    //
    // THE CALL IS BOUNDED BY THE RUN'S OWN BUDGET (board stall, 2026-12-26). It used to be unbounded, with this
    // comment's promise that "the wall-clock cap still catches a tool that never returns" as its only backstop.
    // MEASURED: run 32e217b7 sat on one terminal call from 02:18:37Z to 18:02:18Z and was exempt on every 15s pass
    // for fifteen hours; the cap is a `setTimeout` armed when the run starts (line 5887), so it cannot fire across a
    // host suspend and does not exist after a restart. The three samples in docs/reports/board-stall-2026-12-26.html
    // all took this exemption. A call older than the whole budget the card was given is not a build, it is the
    // silence itself - and even then the reap still has to pass the quiet window, the tree stillness read and the
    // gateway hold, so a run that is writing files or that the gateway is still moving is never touched.
    if ((j.inflight || []).length) {
      const since = this.toolInFlightSince(j);
      const boundMs = this.budgetSecondsFor(j) * 1000;
      if (!since || now - since <= boundMs) return "a tool is in flight";
    }
    if ((j.subagents || []).some((s) => s && s.running)) return "a child is still running";
    if (this.compactingNow(j, now)) return "it is compacting";
    return null;
  }

  // WHEN THE OLDEST CALL THIS CARD IS WAITING ON WAS ISSUED, in ms, or 0 when the card holds no call. The newest is
  // not the question: a card can have four calls stacked behind one that never returned, and the silence belongs to
  // the oldest. `noteToolStart` stamps `at` on every entry (line 6106) and settles clear the list, so an entry with
  // no stamp is a record from an older store: it is counted as no evidence rather than as now.
  toolInFlightSince(j) {
    const list = Array.isArray(j?.inflight) ? j.inflight : [];
    let oldest = 0;
    for (const call of list) {
      const at = Number(call?.at);
      if (Number.isFinite(at) && at > 0 && (!oldest || at < oldest)) oldest = at;
    }
    return oldest;
  }


  // IS THE RUN'S TREE STILL? THE REAPER'S SECOND QUESTION (queue row 1116).
  //
  // MEASURED: row 1112's first run was reaped at 30m05s as a stall while five files in its tree were written INSIDE the
  // 1020s the panel measured as silence (mtimes 09:13 to 09:20). An agent batches its work into single long commands,
  // and a long command says nothing on the stream while it works - so the panel was measuring a STREAM, not the work.
  // This reads the tree instead: a child whose command line names it, or any file under it written since the quiet
  // window opened. Either is work, and a working run is never reaped. `still` is true only when neither is there.
  //
  // AND THE CHILD HALF IS ANSWERED BY THE GATEWAY, NOT BY THE PROCESS TABLE (queue row 1716). MEASURED 2026-12-31: a
  // bounced run's lander child kept its parent's tree on its command line with the parent gone, and this method stood
  // every pass down for two hours on it. So `verdict` - `gatewayLiveness(gate.read).verdict`, the same status read the
  // boot settle takes - files each child:
  //
  //   RUN_ALIVE       the child is in `live` and counts: the run it can belong to is still going
  //   RUN_DEAD        the child is in `orphans` and does NOT count: no child of a terminated run is doing its work
  //   RUN_UNANSWERED  the child is in `unattributed` and does not count: nobody said whose it is, so the callers wait
  //                   a bounded moment (lib/jobs.js ORPHAN_WAIT_MS) and then act, naming it
  //
  // The WRITE half is not gated: a file written now is work by somebody, and no owner is needed to know that. That is
  // also why the reap's own sentence about a still tree stays true under every verdict.
  //
  // The read is bounded (lib/tree-liveness.js): one process-table read per few seconds, shared by every candidate, and
  // one pruned walk that stops at a cap. A tree this panel cannot read is NOT called still: the answer stands a reap
  // down and says so, because a false reap is the defect this exists to stop.
  //
  // The default verdict is RUN_ALIVE, the reading this method had before the rule: a caller that has not asked the
  // gateway gets a child counted as work and a reap standing down, which is the safe half. The reap is the one caller
  // that must be right and it always passes the verdict it read (see `reapStalledRun`), so the rule holds where it
  // decides and no caller can lose it by omission.
  async treeStillness(j, { now = Date.now(), since = null, verdict = RUN_ALIVE } = {}) {
    const tree = jobTreePath(j || {}) || "";
    const openedAt = Number.isFinite(Number(since)) ? Number(since) : this.quietSince(j);
    const base = {
      tree,
      openedAt: Number.isFinite(Number(openedAt)) ? Number(openedAt) : null,
      verdict,
      live: [],
      orphans: [],
      unattributed: [],
      fresh: null,
      newest: null,
      why: "",
    };
    if (!tree) return { ...base, still: true, why: "the card has no tree to read" };
    let read = null;
    try {
      read =
        typeof this.treeLivenessFor === "function"
          ? await this.treeLivenessFor({ tree, since: openedAt, now, job: j })
          : await treeLiveness({ tree, since: openedAt });
    } catch (e) {
      return { ...base, still: false, why: `its tree could not be read (${String((e && e.message) || e)})` };
    }
    const children = Array.isArray(read?.live) ? read.live : [];
    const { live, orphans, unattributed } = attributeChildren(children, verdict);
    const fresh = read?.fresh && read.fresh.path ? read.fresh : null;
    const newest = read?.newest && read.newest.path ? read.newest : fresh;
    return {
      ...base,
      live,
      orphans,
      unattributed,
      fresh,
      newest,
      // A CHILD COUNTS ONLY IN `live` (queue row 1716): under a dead verdict the processes that name the tree are
      // already filed as orphans, and under an unanswered one nobody has said whose they are - neither is work.
      still: live.length === 0 && !fresh,
      why: "",
      truncated: read?.truncated === true,
      tableAt: Number(read?.tableAt) || null,
    };
  }

  // THE CHILD'S OWN PROBE, TAKEN WITH THE PASS (queue row 1636): one question per pid the tree read named - is it still
  // in the process table, and what is its command line. The table is the one this pass already read (a fresh census is
  // seconds of PowerShell on this host, and the read is reused for at most PROCESS_TABLE_TTL_MS), so the record carries
  // BOTH stamps: `at` is the pass that asked, and `tableAt` is when the table it asked of was read. That is the honest
  // form of "does that pid still exist now", and a pid that is already gone is recorded as such rather than dropped -
  // it is what tells a reader the evidence expired.
  async probeStillChildren(still, now = Date.now()) {
    const live = Array.isArray(still?.live) ? still.live : [];
    if (!live.length) return [];
    const tableAt = Number(still?.tableAt) > 0 ? new Date(Number(still.tableAt)).toISOString() : null;
    const out = [];
    for (const child of live) {
      const pid = Number(child && child.pid);
      let probe = null;
      try {
        probe =
          typeof this.childProbeFor === "function"
            ? await this.childProbeFor(pid, { now, child, tableAt })
            : await probeChild(pid, { now });
      } catch (e) {
        probe = {
          pid: Number.isInteger(pid) ? pid : null,
          exists: null,
          name: String((child && child.name) || ""),
          commandLine: String((child && child.commandLine) || ""),
          at: new Date(now).toISOString(),
          why: `the probe could not be taken (${String((e && e.message) || e)})`,
        };
      }
      out.push({
        pid: Number.isInteger(pid) ? pid : null,
        exists: probe?.exists === true ? true : probe?.exists === false ? false : null,
        name: String(probe?.name || (child && child.name) || ""),
        commandLine: String(probe?.commandLine || (child && child.commandLine) || ""),
        at: probe?.at || new Date(now).toISOString(),
        tableAt,
        why: String(probe?.why || ""),
      });
    }
    return out;
  }

  // The one sentence a stood-down reap is journaled with, naming the evidence: the child (with its probe and its command
  // line, never a bare pid - queue row 1636), or the path and its mtime. Since queue row 1716 it also names the
  // AUTHORITY: a child only stands a reap down because the gateway still holds the run, so the sentence quotes the
  // gateway's own answer before it quotes the process.
  treeStillnessSentence(still, now = Date.now()) {
    if (!still) return "";
    const bits = [];
    if (still.why) bits.push(still.why);
    if (still.live.length) {
      const first = still.live[0];
      const more = still.live.length > 1 ? ` and ${still.live.length - 1} more` : "";
      const probe = (Array.isArray(still.probes) ? still.probes : []).find((p) => Number(p?.pid) === Number(first.pid)) || null;
      const cmd = String(probe?.commandLine || first.commandLine || "").replace(/\s+/g, " ").trim();
      const checked = probe?.at ? `, probed at ${probe.at}` : "";
      const gone = probe && probe.exists === false ? ", and it was already gone when probed" : "";
      // THE AUTHORITY FIRST (queue row 1716): the process is evidence only because the gateway still has its run.
      const authority = still.gateway?.why
        ? `${still.gateway.why}, so a child naming the tree can be that run's work`
        : "";
      if (authority) bits.push(authority);
      bits.push(
        `a child ${probe && probe.exists === false ? "had" : "has"} the tree on its command line (pid ${first.pid}${first.name ? `, ${first.name}` : ""}${more}${checked}${gone})${
          cmd ? `: ${cmd.slice(0, 240)}` : ""
        }`,
      );
    }
    if (still.fresh) {
      const age = Math.max(0, now - Number(still.fresh.mtimeMs));
      bits.push(`${still.fresh.path} was written ${fmtWait(age)} ago, inside the window`);
    }
    return bits.join(", and ");
  }

  // THE WAIT, SAID ONCE (queue row 1716): the gateway could not be asked, so a process naming the tree cannot be
  // attributed to the run and nothing is reaped on it - yet. The record carries the deadline, so the next pass does
  // not need to be told again, and the console line is written once per window rather than once per 15s pass.
  orphanWaitFor(j, { now = Date.now(), still = null, liveness = null } = {}) {
    const children = Array.isArray(still?.unattributed) ? still.unattributed : [];
    if (!children.length) {
      if (j?.orphanWait) j.orphanWait = null;
      return { waited: false, expired: false, since: null, endsAt: null };
    }
    const first = !j.orphanWait || !Number.isFinite(Number(j.orphanWait.endsAt));
    if (first) {
      j.orphanWait = {
        since: new Date(now).toISOString(),
        endsAt: now + ORPHAN_WAIT_MS,
        runId: String(j.runId || "") || null,
        pids: children.map((c) => Number(c.pid)).filter((n) => Number.isInteger(n)),
        // The reason is refreshed on every pass (the gateway's error may change) and the LINE is not.
        reason: `reap waited: ${liveness?.why || "the gateway gave no verdict"} - so pid ${
          children[0].pid
        }${children[0].name ? `, ${children[0].name}` : ""} cannot be attributed to the run, and nothing is reaped on a child nobody has said is live; ` +
          `asking again for up to ${Math.round(ORPHAN_WAIT_MS / 1000)}s and then reaping and leaving it`,
      };
      this.push(j, { kind: "dim", text: `\u23f8 ${j.orphanWait.reason}` });
      this.emit(j);
      this.onLog(`run ${j.id}: ${j.orphanWait.reason}`);
    } else {
      j.orphanWait.pids = children.map((c) => Number(c.pid)).filter((n) => Number.isInteger(n));
    }
    const endsAt = Number(j.orphanWait.endsAt);
    return { waited: true, expired: now >= endsAt, since: j.orphanWait.since || null, endsAt };
  }

  // THE ONE DECISION THE REAPER OWES AN ORPHAN, MADE OUT LOUD (queue row 1716): leave it, kill it, or (when the
  // gateway has not answered) wait - never a silent stand-down.
  //
  // LEAVE is the default and the record states its cost where it happens: the reaper did not start that process, it
  // cannot prove no other live run or the reader owns it, and on Windows a process sitting in the tree keeps the
  // directory busy, so a re-cut may need a new tree. What leaving buys is the row's whole point: the CARD is reaped,
  // its row goes back to queued and the tree record is released, so a process nobody can attribute holds nothing.
  //
  // KILL is the reader's opt-in (`config.orphanPolicy: "kill"`): one `taskkill /T /F` on the pid through
  // lib/child-tree.js `killTree`, irreversible and taking whatever that pid started. It is refused while another live
  // run holds the same tree, because the process the command line names can be THAT run's child.
  //
  // WAIT is what an unanswerable gateway gets (ORPHAN_WAIT_MS), after which this method runs with the job's record
  // saying the gateway never answered - so the child is left, named, and the reap is no longer held by it.
  async decideOrphans(j, { still = null, liveness = null, now = Date.now() } = {}) {
    const orphans = Array.isArray(still?.orphans) ? still.orphans : [];
    if (!orphans.length || !j) return [];
    const probes = await this.probeStillChildren({ live: orphans, tableAt: still.tableAt }, now);
    // ANOTHER live run in the same tree, with THIS card excluded by id: `runInTree` answers with the first live run in
    // the tree and that can be the card being reaped, which would hide the other one and let a kill through.
    const otherLive = liveJobsInTree([...this.jobs.values()], still.tree || "", { exceptId: j.id })[0] || null;
    const lastWord = Number(this.sawRunAt(j)) || null;
    const policy = this.orphanPolicy === "kill" ? "kill" : "leave";
    const out = [];
    for (const child of orphans) {
      const probe = probes.find((p) => Number(p?.pid) === Number(child.pid)) || null;
      const started = Date.parse(String(child.startedAt || ""));
      const record = {
        pid: Number(child.pid) || null,
        name: String(child.name || ""),
        commandLine: String(child.commandLine || "").slice(0, 240),
        startedAt: child.startedAt || null,
        // CORROBORATION, recorded rather than relied on: a child that started at or before the last thing this panel
        // heard from the run cannot have been started by anything the run did AFTER that, which is the shape of a
        // child left behind by it.
        startedBeforeLastEvent: Number.isFinite(started) && lastWord ? started <= lastWord : null,
        exists: probe?.exists === true ? true : probe?.exists === false ? false : null,
        probedAt: probe?.at || null,
        action: "left",
        why: "",
        how: "",
      };
      if (policy === "kill" && !otherLive) {
        let killed = null;
        try {
          killed =
            typeof this.killPidFor === "function"
              ? await this.killPidFor(record.pid, { child: record, job: j })
              : await killTree(record.pid);
        } catch (e) {
          killed = { ok: false, how: String((e && e.message) || e) };
        }
        if (killed?.ok) {
          record.action = "killed";
          record.how = String(killed.how || "");
          record.why = `killed it (${record.how}): its run is gone from the gateway, so the process cannot be doing its work`;
        } else {
          record.how = String(killed?.how || "");
          record.why = `could not kill it (${record.how || "no answer"}), so it was left running`;
        }
      } else if (policy === "kill" && otherLive) {
        record.why = `left it: another live run (${otherLive.id}) holds the same tree, so the process this command line names can be that run's child`;
      } else {
        record.why = `left it running: the reaper did not start it and cannot prove no other live run or the reader owns it (leaving costs a busy tree directory on Windows; killing costs a process nobody can attribute)`;
      }
      out.push(record);
    }
    return out;
  }

  // JOURNAL THE EXEMPTION ONCE PER RUN (queue row 1116): the card and the panel log both carry what the tree showed, so a
  // reader can see why a quiet run was left alone. The record is refreshed every pass - and each pass PROBES the child it
  // names (queue row 1636), so `treeExempt.probe` and the card's own `childProbe` answer "does that pid still exist now,
  // and what is its command line" instead of leaving a pid that goes stale a minute later. The LINE is written once,
  // because this sweep runs every 15s and a working tree would otherwise be a transcript of one file's mtime.
  async noteTreeExemption(j, still, now = Date.now()) {
    if (!j || !still || still.still) return null;
    const probes = Array.isArray(still.probes) ? still.probes : await this.probeStillChildren(still, now);
    const why = `reap stood down: the run's tree is still being worked in - ${this.treeStillnessSentence({ ...still, probes }, now)}`;
    const first = !j.treeExempt;
    const newest = probes.find((p) => p.exists !== false) || probes[0] || null;
    j.treeExempt = {
      at: new Date(now).toISOString(),
      reason: why,
      live: still.live.map((c) => ({ pid: c.pid, name: c.name || "", startedAt: c.startedAt || null })),
      // THE AUTHORITY THE STAND-DOWN RESTS ON (queue row 1716): a child is evidence of work only because the gateway
      // still holds the run, so the record says which answer that was - `alive`, with the gateway's own words - and
      // not a process table on its own.
      gateway: still.gateway ? { verdict: still.gateway.verdict, status: still.gateway.status || null, why: still.gateway.why } : null,
      // The child's own probe, beside the read that named it: `exists` is the answer AT `at`, and `commandLine` is what
      // a reader can re-check by hand. A card keeps the last one in `childProbe` for its stall read.
      probe: newest,
      probes,
      fresh: still.fresh ? { path: still.fresh.path, mtimeMs: still.fresh.mtimeMs } : null,
      windowSeconds: Math.round(this.stallQuietMs / 1000),
    };
    if (newest) j.childProbe = newest;
    if (first) {
      this.push(j, { kind: "dim", text: `\u23f8 ${why}` });
      this.emit(j);
      this.onLog(`run ${j.id}: ${why}`);
    } else {
      // THE CHILD THAT LEFT (queue row 1636). The measured card's last line named a pid and that pid was gone a minute
      // later, with the line still standing as the card's evidence. When a pass no longer finds a child the previous one
      // named, the transcript gets ONE correction naming it and the command line it was running, so a reader who comes
      // later is not handed a dead pid as the last word about a live or dead run.
      const previous = Array.isArray(j.lastProbes) ? j.lastProbes : [];
      const nowPids = new Set(probes.map((p) => Number(p.pid)).filter((n) => Number.isInteger(n)));
      const left = previous.filter((p) => p && Number.isInteger(Number(p.pid)) && !nowPids.has(Number(p.pid)));
      for (const child of left) {
        const cmd = String(child.commandLine || "").replace(/\s+/g, " ").trim();
        this.push(j, {
          kind: "dim",
          text: `\u21e2 the child this card last stood down for has left the tree: pid ${child.pid}${child.name ? `, ${child.name}` : ""} was ${child.exists === false ? "already gone" : "in the process table"} when probed at ${child.at || "?"}${cmd ? ` (its command line was ${cmd.slice(0, 240)})` : ""}`,
        });
      }
      if (left.length) {
        this.emit(j);
        this.onLog(`run ${j.id}: the child the last stand-down named has left the tree (pid ${left.map((p) => p.pid).join(", ")})`);
      }
    }
    j.lastProbes = probes;
    return j.treeExempt;
  }

  // IS THIS QUIET RUN STALLED? THE STANDING RULE, ANSWERED FROM THE RECORD (queue row 1636).
  //
  // The rule a manager follows is "a quiet run is stalled only when its last event is a completed tool result, no child
  // of its tree is alive and no approval is open". After a bounce it could not be applied, because every one of the
  // three facts had to be re-established by hand from a card that had stopped moving: the measured card's last line
  // named a child by pid, and that pid was already gone when a reader went to look. So the record answers the rule
  // itself, and the child fact is a PROBE - whether that pid existed when the reaper looked, its command line, and the
  // instant of the check - never a bare pid a minute out of date.
  //
  // `stalled` is tri-state on purpose: true and false are answers, and null is a question still open (no child has been
  // probed for this card, or the card is not quiet yet). A missing fact is never reported as "not stalled".
  stallRead(j, now = Date.now()) {
    // A PROBE IS EVIDENCE ONLY WHILE IT IS RECENT (queue row 1636): a pid checked an hour ago says nothing about now, and
    // standing on it is the stale snapshot the row is about. Past the quiet window the child fact is unanswered - unless
    // the probe itself says the child is STILL THERE, which cannot go stale in the direction that matters (a pid that
    // was alive then may have exited, but a record of it is not evidence that it is gone).
    const recorded = j?.childProbe || null;
    const stamped = Date.parse(String(recorded?.at || ""));
    const recent = Number.isFinite(stamped) && now - stamped <= this.stallQuietMs;
    const probe = recorded;
    const lastEvent = {
      name: j?.lastEventName || null,
      at: Number(j?.workerAt) || null,
      completedTool: String(j?.lastEventName || "") === "tool.completed",
    };
    const approvalOpen = Boolean(j?.approval);
    const childAlive = !recorded ? null : recorded.exists === true ? true : recent ? false : null;
    const quiet = this.quietSecondsOf(j, now);
    const quietPast = quiet !== null && quiet * 1000 >= this.stallQuietMs;
    const child = recorded
      ? {
          pid: recorded.pid ?? null,
          exists: recorded.exists === true,
          name: String(recorded.name || ""),
          commandLine: String(recorded.commandLine || ""),
          at: recorded.at || null,
          recent,
          why: String(recorded.why || ""),
        }
      : null;
    const childText = child
      ? `pid ${child.pid}${child.name ? `, ${child.name}` : ""} was ${child.exists ? "in the process table" : "already gone"} when probed at ${child.at}${child.commandLine ? ` (its command line was ${child.commandLine})` : ""}`
      : "";
    let stalled = null;
    let why = "";
    if (!quietPast) {
      stalled = false;
      why = `the run is not quiet past the window yet (${Math.round(Number(quiet) || 0)}s)`;
    } else if (!lastEvent.completedTool) {
      stalled = false;
      why = lastEvent.name
        ? `the run's last event was ${lastEvent.name}, not a completed tool result, so its silence may be inside work`
        : "the run has not said what its last event was, so a completed tool result cannot be confirmed";
    } else if (approvalOpen) {
      stalled = false;
      why = "an approval is open, so the run is waiting on a person rather than stalled";
    } else if (childAlive === null) {
      stalled = null;
      why = child
        ? `the last child probe (${childText}) is older than the quiet window, so "no child is alive" is unanswered now`
        : `no child of its tree has been probed for this card, so "no child is alive" is unanswered`;
    } else if (childAlive) {
      stalled = false;
      why = `a child of its tree is alive: ${childText}`;
    } else {
      stalled = true;
      why = `the last event was a completed tool result (${lastEvent.name}${lastEvent.at ? ` at ${new Date(lastEvent.at).toISOString()}` : ""}), ${childText}, and no approval is open`;
    }
    return {
      stalled,
      why,
      lastEvent,
      child,
      approvalOpen,
      quietSeconds: quiet === null ? null : Math.round(quiet),
      windowSeconds: Math.round(this.stallQuietMs / 1000),
      workerActiveAt: workerActiveAt(j),
      // The panel's own last word, served BESIDE the worker's clock so a reader can see which of the two moved: a card
      // whose beat is fresh and whose worker is silent is the shape the bounce produced, and it is not life.
      panelBeatAt: panelBeatAt(j),
    };
  }

  // The card's stuck-turn readout, from the job's own fields. Null while the run is moving. `reaped` is the panel's
  // own record of stopping it; `quiet` is a live run whose stream has gone silent past the window (a person should
  // see it before the reaper takes it); `compacting` is a silence the gateway explained, drawn so the quiet chip
  // does not accuse a run that is doing exactly what it should.
  stuckOf(j, now = Date.now()) {
    if (!j) return null;
    if (j.reaped) {
      return {
        state: "reaped",
        at: j.reaped.at || null,
        quietSeconds: j.reaped.quietSeconds ?? null,
        budgetSeconds: j.reaped.budgetSeconds ?? null,
        windowSeconds: j.reaped.windowSeconds ?? null,
        reason: j.reaped.reason || "",
        // What the gateway said in the pass that let the reap through, so a card stopped while its run still read
        // `running` says so instead of implying the gateway had gone quiet too (queue row 1022).
        gateway: j.reaped.gateway || null,
      };
    }
    if (!isLiveJobStatus(j.status)) return null;
    // The chip is about a RUN. A turn held for a run slot (`waiting`) or one still cutting its tree (`starting`)
    // has no stream to be quiet on, and calling either stuck would accuse the panel's own work.
    if (String(j.status) !== "running") return null;
    // STRANDED comes before QUIET: the sweep has already proved that nothing on the gateway holds what this card is
    // waiting for, so the silence is not a long build and the reader must not be told it is merely quiet. The tree is
    // named on the chip because that is the thing a person has to go and look at.
    if (j.stranded) {
      return {
        state: "stranded",
        at: j.stranded.at || null,
        quietSeconds: j.stranded.quietSeconds ?? null,
        windowSeconds: j.stranded.windowSeconds ?? null,
        runStatus: j.stranded.runStatus || "",
        parked: j.stranded.parked || "nothing",
        tree: j.stranded.tree || "",
        treePath: j.stranded.treePath || "",
        treeName: j.stranded.treeName || "",
        reason: j.stranded.why || "",
      };
    }
    const quiet = this.quietSecondsOf(j, now);
    if (quiet === null) return null;
    if (this.compactingNow(j, now)) {
      return { state: "compacting", quietSeconds: Math.round(quiet), reason: j.lastStatus?.text || "" };
    }
    const windowSeconds = Math.round(this.stallQuietMs / 1000);
    if (quiet * 1000 < this.stallQuietMs) return null;
    const budgetSeconds = this.budgetSecondsFor(j);
    const stall = this.stallRead(j, now);
    return {
      state: "quiet",
      quietSeconds: Math.round(quiet),
      windowSeconds,
      budgetSeconds,
      overBudget: this.ageSecondsOf(j, now) > budgetSeconds,
      // THE STANDING RULE, ANSWERED HERE (queue row 1636): the last event, the child's own probe, whether an approval is
      // open, and the verdict they add up to. `stalled` is null while a fact is missing, never false by default.
      stalled: stall.stalled,
      stallWhy: stall.why,
      lastEvent: stall.lastEvent,
      child: stall.child,
      approvalOpen: stall.approvalOpen,
      workerActiveAt: stall.workerActiveAt,
      panelBeatAt: stall.panelBeatAt,
      // A reap this board already stood down, and why: the gateway says the run is still running and has moved
      // since the panel last heard it, so the silence is the panel's stream, not the agent (queue row 1022).
      held: j.reapHeld ? { at: j.reapHeld.at || null, reason: j.reapHeld.reason || "", runStatus: j.reapHeld.runStatus || null, updatedAt: j.reapHeld.updatedAt ?? null } : null,
    };
  }

  // Stop one stalled run: the panel's own cancel path first (the same `cancel()` POST /api/jobs/cancel reaches),
  // then the terminal word and the reason. `terminate` is stamped BEFORE the cancel, because `stop()` records the
  // reader as who ended it and this end is the reaper's.
  async reapStalledRun(j, { now = Date.now(), quietSeconds = null, ageSeconds = null, budgetSeconds = null, treeStill = null } = {}) {
    if (!j) return null;
    const quiet = quietSeconds ?? this.quietSecondsOf(j, now) ?? 0;
    const budget = budgetSeconds ?? this.budgetSecondsFor(j);
    const age = ageSeconds ?? this.ageSecondsOf(j, now);
    const windowSeconds = Math.round(this.stallQuietMs / 1000);
    // THE GATEWAY IS ASKED BEFORE THE PANEL ACTS (queue row 1022). A card re-attached after a restart can hold a
    // run whose event transport the gateway has already freed; its status still reads running and keeps moving.
    // That run is alive and unheard, not quiet, so the reap stands down and the card says why.
    const gate = await this.gatewayMovedBy(j, { now });
    if (gate.moved) {
      const read = gate.read;
      const why =
        `reap held: the gateway says run ${j.runId} is running and has moved since this panel last heard it ` +
        `(updated_at ${new Date(read.updatedAt).toISOString()}, the panel last heard it ${new Date(gate.saw).toISOString()}) ` +
        `- the panel's own silence is not the run's`;
      // The record is refreshed every pass, but the console line is written ONCE per hold: this sweep runs every
      // 15s and a live run moves its `updated_at` with every event, so a line per pass would be a transcript of the
      // gateway instead of one sentence to the reader.
      const first = !j.reapHeld;
      j.reapHeld = {
        at: new Date(now).toISOString(),
        reason: why,
        runStatus: read.status,
        updatedAt: read.updatedAt,
        lastEvent: read.lastEvent,
        sawAt: gate.saw || null,
        quietSeconds: Math.round(quiet),
        windowSeconds,
      };
      if (first) {
        this.push(j, { kind: "dim", text: `\u23f8 ${why}` });
        this.emit(j);
        this.onLog(`run ${j.id}: ${why}`);
      }
      return null;
    }
    // THE TREE, BEFORE THE SENTENCE (queue row 1116). A quiet stream and a spent budget are two thirds of a stall; the
    // third is a STILL tree. A live child in it, or any file written under it since the quiet window opened, is a run
    // that is working inside one long command - reaping it is the defect row 1112 measured. The exemption is journaled
    // once per run, naming the child or the path and its mtime, and the card stays live.
    //
    // BUT A PROCESS IS NOT EVIDENCE OF LIFE (queue row 1716). The verdict below comes from the SAME status read that
    // refused the hold above - one request, not two - and it decides what a child that names the tree means:
    //
    //   alive        it can be this run's work: the child stands the reap down (a long test is exactly this shape), and
    //                the sentence quotes the gateway's answer, so the stand-down rests on the authority and not on a
    //                command line
    //   dead         no child can be doing this run's work: the process is an ORPHAN of a terminated run. The reap
    //                PROCEEDS, and `decideOrphans` names it and records the decision - leave (the default), kill (the
    //                reader's opt-in) - instead of standing down for it for ever
    //   unanswered   nobody has said whose child it is: nothing is reaped on an attribution nobody made, and nothing is
    //                stood down on one either, so the pass WAITS (ORPHAN_WAIT_MS) and says so once, then reaps and
    //                leaves the child, named
    const liveness = gatewayLiveness(gate.read);
    const still = treeStill || (await this.treeStillness(j, { now, since: now - quiet * 1000, verdict: liveness.verdict }));
    // The verdict rides with the read so every sentence built from `still` can quote the authority it rests on.
    still.gateway = liveness;
    if (!still.fresh && (still.unattributed || []).length) {
      // A CHILD NOBODY HAS ATTRIBUTED (queue row 1716): wait a bounded moment for the gateway, saying so once, and
      // reap after it - the alternative is the two-hour stand-down this row measured.
      const waiting = this.orphanWaitFor(j, { now, still, liveness });
      if (!waiting.expired) return null;
      // The window is spent and the gateway still has not answered: the child becomes an orphan this pass cannot
      // attribute, which `decideOrphans` records on the reap. It is NOT a reason to stand down again.
      still.orphans = still.unattributed.slice();
      still.unattributed = [];
      still.still = true;
    }
    if (!still.still) {
      await this.noteTreeExemption(j, still, now);
      return null;
    }
    // THE ORPHAN'S OWN DECISION, TAKEN BEFORE THE REAP IS WRITTEN (queue row 1716). Recorded on the card: what the
    // process is, the gateway's answer that made it an orphan, and what the panel did about it.
    const orphans = await this.decideOrphans(j, { still, liveness, now });
    const newestSaid = still.newest ? ` (the newest file is ${still.newest.path}, written ${new Date(Number(still.newest.mtimeMs)).toISOString()})` : "";
    // THE TREE HALF, WORDED FOR THE CASE IT IS (queue row 1716). With an orphan in it, "no live child" would read as a
    // contradiction to a reader looking at a live pid: the child is not a LIVE child (its run is gone), and the sentence
    // says so in the terms that are true.
    const treeSaid = still.tree
      ? orphans.length
        ? `; its tree was still for a run the gateway no longer holds: nothing written under it since the window opened${newestSaid}; ${liveness.why} - so ${orphanSentenceOf(orphans)}`
        : `; its tree was still: no live child and nothing written under it since the window opened${newestSaid}`
      : "";
    const reason =
      `reaped: nothing on the run's stream for ${fmtWait(quiet * 1000)} (the ${fmtWait(this.stallQuietMs)} quiet window) ` +
      `and the run is ${fmtWait(age * 1000)} old, past its ${budget}s budget${treeSaid}`;
    this.terminate(j, "reaper", {
      quietSeconds: Math.round(quiet),
      budgetSeconds: budget,
      windowSeconds,
      // The third fact the sentence had to name (queue row 1116): the tree was READ and it was still. Absent when the
      // card has no tree, so a reap never claims a tree it did not look at. The gateway's verdict and any orphan the
      // reap named ride with it (queue row 1716), because a tree that was "still" for a run the gateway does not hold
      // and a tree that was still for no reason at all are different facts.
      treeStill: still.tree
        ? {
            tree: still.tree,
            newest: still.newest || null,
            checkedAt: new Date(now).toISOString(),
            gateway: { verdict: liveness.verdict, status: liveness.status || null, why: liveness.why },
            orphans,
          }
        : null,
    });
    // The panel's own cancel path. `cancel()` is synchronous and fires the gateway's stop; a 404 there is the
    // gateway already having forgotten the run, which is no reason to leave the card live.
    let cancelAsked = false;
    try {
      cancelAsked = Boolean(this.cancel(j.id));
    } catch (e) {
      this.onLog(`run ${j.id}: the reaper could not take the cancel path (${String((e && e.message) || e)})`);
    }
    j.status = "interrupted";
    j.error = reason;
    // A hold that stood the last pass down is spent: the gateway's clock has stopped moving this run, which is the
    // one fact the hold was waiting on (queue row 1022). A tree exemption is spent the same way: the tree is what the
    // reap just measured, and a stale "it was moving" beside a reap that happened would contradict it.
    j.reapHeld = null;
    j.treeExempt = null;
    // The bounded wait for an unanswerable gateway is spent the same way (queue row 1716): the reap just happened, so
    // a record that says "waiting" would contradict it.
    j.orphanWait = null;
    j.reaped = {
      at: new Date(now).toISOString(),
      reason,
      quietSeconds: Math.round(quiet),
      budgetSeconds: budget,
      windowSeconds,
      cancelAsked,
      // What the gateway said in the pass that let the reap through (queue row 1022). A run can be stopped while
      // its status still reads running - the guard allows that once the gateway's own clock has stopped moving -
      // and the card must be able to say so instead of implying the gateway had already called it quiet.
      gateway: gate.read || null,
    };
    j.awaitingGateway = false;
    j.endedAt = j.endedAt || new Date(now).toISOString();
    // THE REAP ENDS THE RUN, SO IT RELEASES ITS TREE (the same rule `settle()` states, queue row 1265, and the thing
    // queue row 1716's orphan is about): the tree record goes the moment the panel has decided the run is over, so a
    // process nobody can attribute holds nothing. A reap that left the entry behind held the tree until the next
    // ledger sweep asked the gateway again, which is exactly the wait this row exists to end.
    this.releaseRunHold(j.runId, `the reaper stopped run ${j.runId || j.id}`);
    // THE SALVAGE, BEFORE the card settles: the files this run left are committed in its tree, so no reap leaves
    // uncommitted work and every gate that follows reads a clean branch with a commit of its own.
    const salvage = await this.salvageRun(j, { reason }).catch((e) => ({ ok: false, why: String((e && e.message) || e) }));
    if (salvage?.committed) j.reaped.salvage = { sha: salvage.sha, message: salvage.message, files: salvage.files };
    // THE ORPHAN THE REAP LEAVES BEHIND, SAID ON THE CARD (queue row 1716). A reader who comes later sees the process
    // still in the table and the card already ended, so the card itself is what explains the difference - named by pid
    // and command line, with the gateway's answer and the decision the panel took, never "reap stood down".
    if (orphans.length) j.reaped.orphans = orphans;
    for (const orphan of orphans) {
      const cmd = String(orphan.commandLine || "").replace(/\s+/g, " ").trim();
      // ONE SENTENCE, IN BOTH PLACES (queue row 1716): the card's console and the panel log say the same thing, so a
      // reader who comes to either of them learns the pid, the command line, the gateway's answer and the decision.
      const said =
        `\u21e2 orphan ${orphan.action === "killed" ? "killed" : "left"}: pid ${orphan.pid}${orphan.name ? `, ${orphan.name}` : ""}${
          cmd ? ` (${cmd.slice(0, 200)})` : ""
        } - ${liveness.why}, so it cannot be doing this run's work; ${orphan.why}`;
      this.push(j, { kind: "dim", text: said });
      this.onLog(`run ${j.id}: ${said}`);
    }
    this.push(j, { kind: "dim", text: `\u23f9 ${reason}` });
    // The same tail `settle()` runs, without the run's own terminal event: the poller and the clocks stop, the
    // stream is dropped, and the card gets its outcome (the reaper is the termination, lib/completion.js).
    clearTimeout(j.timer);
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
    j.statsTimer = null;
    try {
      j.ctrl?.abort();
    } catch {
      /* already closed */
    }
    this.finalise(j);
    this.emit(j);
    this.schedulePersist();
    this.onLog(`run ${j.id}: ${reason}${j.runId ? ` (${j.runId})` : ""}`);
    return j;
  }

  // THE TREE A LOOPING RUN IS IN, READ BEFORE THE LOOP IS CALLED A LOOP (queue row 1184).
  //
  // MEASURED: the loop detector raised "2-call cycle repeated 3 times ... nothing written or committed since the loop
  // began" against a run that had six modified files under its tree and had written its test file a minute before the
  // notice. The ordinary red-green rhythm (run the test, edit, run it again) was read as a loop because the detector
  // counted call pairs and never asked whether the TREE moved between the cycles.
  //
  // So each tick reads the newest file written under the tree of every live run whose console already shows a repeat,
  // and stamps it as `j.treeWrite`. lib/loop-wake.js `treeWriteOf` then holds the notice to that stamp: a repeat with
  // a write between its calls resets the count and raises nothing, and a run whose tree has not been read yet is
  // deferred to the next pass instead of being judged on the console alone. Only a run with a loop shape is walked,
  // and at most once per run per 15s (lib/assistant/loop-watch.js), so a board of ordinary runs costs no read at all.
  async sweepLoopTrees({ now = Date.now(), read = null } = {}) {
    const stamped = await stampLoopTrees([...this.jobs.values()], { now, ...(typeof read === "function" ? { read } : {}) });
    if (stamped.length) this.schedulePersist?.();
    return stamped;
  }

  // One pass over the board. Returns the cards it reaped, so a caller can say how many.
  async sweepStalledRuns({ now = Date.now() } = {}) {
    const reaped = [];
    for (const j of [...this.jobs.values()]) {
      if (!isLiveJobStatus(j.status) || !j.runId) continue;
      // The assistant's own turn is stopped (or exempted) by its quiet watchdog, not here: one owner per clock.
      if (j.assistant) continue;
      // A run the reader cancelled is theirs, and the gateway already has the stop.
      if (j.cancelRequested || j.termination?.by === "reader") continue;
      const quiet = this.quietSecondsOf(j, now);
      if (quiet === null || quiet * 1000 < this.stallQuietMs) continue;
      const budget = this.budgetSecondsFor(j);
      const age = this.ageSecondsOf(j, now);
      if (!(age > budget)) continue;
      if (this.reapExempt(j, now)) continue;
      // A held reap returns null: the gateway said the run is alive and moving, so nothing was stopped and the
      // caller must not count it (queue row 1022).
      const stopped = await this.reapStalledRun(j, { now, quietSeconds: quiet, ageSeconds: age, budgetSeconds: budget });
      if (stopped) reaped.push(j);
    }
    return reaped;
  }

  // The landing time box (lib/watchdog.js), on the same 15s clock as the reaper: a live landing that is IDLE past its
  // box without a push is emitted ONCE so its card repaints with the flag, and emitted once more when the flag clears
  // (a push arrived). Nothing is cancelled or re-issued here - the per-run knobs that would kill a run are a gateway
  // patch this panel cannot assume, so the flag is the deliverable and the kill stays the manager's.
  sweepLandingBoxes({ now = Date.now() } = {}) {
    const flagged = [];
    if (!this.landingFlagged) this.landingFlagged = new Set();
    const live = new Set();
    for (const j of this.jobs.values()) {
      live.add(j.id);
      const box = landingBoxOf(j, now);
      const was = this.landingFlagged.has(j.id);
      if (box && !was) {
        this.landingFlagged.add(j.id);
        flagged.push(j);
        this.emit(j);
      } else if (!box && was) {
        // A tool call in flight is the gate running, not the flag clearing: noteToolStart already emitted a summary
        // with landingBox null (the chip is gone from the card while the call is out), so holding the record spends
        // no second repaint and the next idle pass does not announce the same landing again.
        if (hasToolInFlight(j)) continue;
        this.landingFlagged.delete(j.id);
        this.emit(j);
      }
    }
    // A card that left the store takes its flag with it, so a new run reusing the id is judged on its own clock.
    for (const id of [...this.landingFlagged]) if (!live.has(id)) this.landingFlagged.delete(id);
    return flagged;
  }

  // ---- forced compaction -----------------------------------------------------------------------
  // A thread's context can pass the ceiling its card measures without the gateway ever compacting: turn 56 held
  // 339K of context and reported zero compressions over 56 turns, because the gateway only compresses when ITS
  // preflight threshold is met (agent/turn_context_compaction.py), and a model with a large window never reaches
  // it. The panel's own readout already knows the share (`stats.context_used` against the card's ceiling), so the
  // trigger is a fact the panel can see.
  //
  // The ask goes to the gateway's compaction control for a live run - POST /v1/runs/{id}/compact, the sibling of
  // the stop/steer/approval controls the local runs-API patch adds (docs/hermes-runs-api-knobs.diff's family) -
  // and is gated on `features.run_compact`, so a stock build is never sent a field it cannot honour. What the
  // gateway ANSWERS is what lands on the job (`compaction.state`): asked, refused, unsupported, unreachable. The
  // panel never writes "compacted" on its own: a compaction it cannot see would be a claim, not a measurement.
  //
  // ONCE PER CROSSING. A crossing is the 10-point band of context the thread has entered (80-89, 90-99, 100+):
  // inside a band the panel asks once, and a second sweep at the same band does nothing. A drop back BELOW the
  // threshold re-arms the card, so a later climb is a new crossing and is asked again. A run the gateway is
  // already compacting is never asked to compact.

  // The thread's context as a share of the ceiling its card measures against: the reader's own ceiling when one is
  // set, else the model's window as the store measured it. Null when there is no honest number to judge.
  contextPercentOf(j) {
    const stats = j?.stats || {};
    const used = Number(stats.context_used);
    const ceiling = Number(this.contextLimitFor(j?.thread)) || Number(stats.context_max) || 0;
    if (Number.isFinite(used) && used > 0 && ceiling > 0) return (used / ceiling) * 100;
    const stored = Number(stats.context_percent);
    return Number.isFinite(stored) ? stored : null;
  }

  // The 10-point band a context share falls in. 100 and above share the top band: there is nothing to ask twice.
  compactionBand(percent) {
    return Math.min(100, Math.floor(Number(percent) / 10) * 10);
  }

  // Ask the gateway to compact one live run NOW. Idempotent per crossing (see above): a second call at the same
  // band, or a call while a compaction is in flight, answers `{ ok: false, why }` and changes nothing.
  async compact(id, { percent = null, now = Date.now() } = {}) {
    const j = this.jobs.get(String(id || ""));
    if (!j) return { ok: false, why: "no such job" };
    if (!isLiveJobStatus(j.status) || !j.runId) return { ok: false, why: "not a live run" };
    if (this.compactingNow(j, now)) return { ok: false, why: "already compacting" };
    const pct = percent !== null && percent !== undefined && Number.isFinite(Number(percent)) ? Number(percent) : this.contextPercentOf(j);
    const band = this.compactionBand(pct);
    if (j.compaction && Number(j.compaction.band) >= band) return { ok: false, why: "already asked at this crossing" };
    const at = new Date(now).toISOString();
    j.compaction = { at, band, percent: Math.round(pct), threshold: this.compactPercent, state: "asking" };
    this.emit(j);
    const caps = this.transport?.capabilities || null;
    if (caps && caps.runCompact === false) {
      j.compaction = {
        ...j.compaction,
        state: "unsupported",
        why: "this gateway build exposes no compaction control (features.run_compact is false)",
      };
      this.emit(j);
      this.schedulePersist();
      this.onLog(`run ${j.id}: context at ${Math.round(pct)}% — this gateway build has no compaction control, so nothing was asked`);
      return { ok: false, unsupported: true, why: j.compaction.why, job: j };
    }
    let http = null;
    let why = "";
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${encodeURIComponent(j.runId)}/compact`, {
        method: "POST",
        headers: this.headersFor(j),
        body: JSON.stringify({ reason: `context at ${Math.round(pct)}% of the ceiling (threshold ${this.compactPercent}%)`, percent: Math.round(pct) }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      http = Number(res.status) || null;
      if (!res.ok) {
        why = res.status === 404 || res.status === 405
          ? `the gateway build has no compaction route (HTTP ${res.status})`
          : `the gateway refused the compaction (HTTP ${res.status})`;
      }
    } catch (e) {
      why = e?.name === "AbortError" ? "no answer from the gateway within 10s" : transportErrorText(e);
    }
    j.compaction = {
      ...j.compaction,
      state: why ? (http === 404 || http === 405 ? "unsupported" : "refused") : "asked",
      http,
      why,
    };
    this.emit(j);
    this.schedulePersist();
    this.onLog(
      `run ${j.id}: context at ${Math.round(pct)}% — compaction ${j.compaction.state}${http ? ` (HTTP ${http})` : ""}${why ? `: ${why}` : ""}`,
    );
    return {
      ok: j.compaction.state === "asked",
      state: j.compaction.state,
      unsupported: j.compaction.state === "unsupported",
      why,
      http,
      job: j,
    };
  }

  // One pass over the live cards: every thread past the compaction threshold that has not been asked at this
  // crossing is asked. Returns one entry per ask, so a caller can log what the panel did.
  async sweepCompaction({ now = Date.now() } = {}) {
    const asked = [];
    for (const j of [...this.jobs.values()]) {
      if (!isLiveJobStatus(j.status) || !j.runId) continue;
      const pct = this.contextPercentOf(j);
      if (!Number.isFinite(pct)) continue;
      if (pct < this.compactPercent) {
        // Back below the threshold: the next climb is a NEW crossing, so the record that stops a second ask at the
        // same band has to go. A settled card keeps whatever it recorded (the summary is the history).
        if (j.compaction) {
          j.compaction = null;
          this.emit(j);
        }
        continue;
      }
      if (this.compactingNow(j, now)) continue;
      const r = await this.compact(j.id, { percent: pct, now });
      if (r.ok || r.unsupported || r.state === "refused") asked.push({ id: j.id, ...r });
    }
    return asked;
  }

  // A turn's results were delivered back to it (by the panel's collect). Persisted with the job so the
  // offer does not come back on the next reload.
  markCollected(turnId, collectedBy) {
    const j = this.jobs.get(String(turnId || ""));
    if (!j) return false;
    j.collected = { at: new Date().toISOString(), by: collectedBy || null };
    this.emit(j);
    this.schedulePersist();
    return true;
  }

  // ---- steering / stopping -------------------------------------------------------------
  // The whole reason for this transport: a running turn can be corrected without starting a new one.
  // The TODO block for a job's tree, as it stands RIGHT NOW — the same block a new brief is handed. A steer lands in
  // a turn that may have been running for an hour, so it carries the list as it is at this moment (with its ids)
  // rather than the one the worker was handed when it started. Empty string when this run has no tree of its own:
  // no path at all, a STATE directory (lib/paths.js STATE_DIR_NAMES), or a directory that holds no `.git` — see the
  // guard below, which is the same refusal `create()` makes with `anchorCwd: false`.
  todoTailFor(j) {
    if (!this.todos || !j) return "";
    const treePath = j.worktreePath || j.ownerPath || j.cwd;
    if (!treePath) return "";
    const where = String(treePath).split("\\").join("/").replace(/\/+$/, "");
    // A list belongs to a WORKTREE, and not every run's directory is one. The assistant's own turn runs in
    // `state/assistant-cwd` (lib/paths.js STATE_DIR_NAMES) — empty, no `.git`, and no branch for `git log <base>..HEAD`
    // to answer — and a released/evicted tree leaves a directory that exists with no `.git` in it. Either way the
    // block would tell the run to reconcile its list against a branch its tree does not have. The create path already
    // refuses this with `where && opts.anchorCwd !== false`; this is the same refusal for the two paths that carry the
    // block to a run already in flight (a steer, and a revived thread's card).
    //
    // The NAME is checked first because it is the fact the panel owns: a stray `.git` inside a state folder must not
    // turn it into a tree a run may be told to reconcile against.
    const leaf = (where.split("/").filter(Boolean).pop() || "").toLowerCase();
    if (STATE_DIR_NAMES.includes(leaf)) return "";
    if (!treeOnDisk(where).there) return "";
    const list = this.todos.forRow(null, treePath, { journal: 0 });
    const block = todoBlockText(list, where, "");
    return block ? `\n\n---\n\n${block}` : "";
  }

  // What the card may offer: an approval it can actually answer. A turn with no run id has no route to post to,
  // a record the host allowed no choice on has nothing to send, a window that has closed is over whatever the
  // reconcile's clock says, and a record the gateway proved it no longer holds is a phantom. Each is drawn as
  // the closed note instead of live buttons, so the reader is never invited to press what cannot be answered.
  approvalAnswerable(j) {
    const a = j?.approval;
    if (!a || !j.runId) return false;
    if (!Array.isArray(a.choices) || !a.choices.length) return false;
    if (a.answerable === false) return false;
    const deadline = Number(a.deadline);
    if (Number.isFinite(deadline) && Date.now() >= deadline) return false;
    return true;
  }

  // Is this card parked on an approval that is still open? The window is the gateway's own, so an approval whose
  // deadline has passed (the sweep has not repainted the card yet) does not block a steer the gateway would take.
  // `approvalDone` is deliberately NOT a gate: `approval.responded` and `settle` clear `j.approval`, so a park still
  // on the card is still a park — even on a turn whose earlier approval was answered.
  approvalPending(j) {
    return approvalOpen(j?.approval);
  }

  // ---- a run's own approval, in the permission history's terms --------------------------------------------------
  // THE RECORD AND THE CARD ARE ONE FACT. The card is drawn from `j.approval`; the header's Permissions popup and
  // its count are drawn from lib/permissions-history.js, which used to hear only from the CLI approval transport
  // (lib/approvals.js) - a door a run's own approval never goes through. So a run parked on a flagged command was
  // visible on the card and invisible to the button, measured 2026-11-26: "waiting on you ... 6m left" beside
  // "No permission request has reached this panel yet" and `total 0`. The four methods below are the run's half of
  // that one record: `reportApproval` tells the store what happened, `liveApprovals` is what the popup may answer
  // RIGHT NOW, `approvalByKey` addresses the job from the id the store knows, and `adoptParkedApproval` rebuilds a
  // park whose event this panel never saw.

  // The id the permission history knows this approval by. Frozen on the record the first time it is computed: an
  // answer that later resolves the gateway's prompt id must still settle the record that was already written.
  approvalKey(j, a = j?.approval) {
    if (!a) return "";
    if (a.historyKey) return String(a.historyKey);
    const key = approvalHistoryKey(j, a);
    a.historyKey = key;
    return key;
  }

  // The transport's copy of a rebuilt approval leaves with the card's box: `lib/approvals.js retire` records the
  // decision (the reader's choice when there was one, else the fail-closed `deny`) so a plugin still polling
  // `GET /api/approvals/<prompt id>` collects a verdict instead of reading the request as one that never existed.
  // Nothing here throws: a transport that cannot write is a log line, never a box that stays on the board.
  retireRegisteredApproval(j, a, { choice = "deny", why = "" } = {}) {
    const id = String(a?.requestId || "").trim();
    if (!id || !this.retireApproval) return null;
    try {
      const out = this.retireApproval(j, id, { choice, why });
      // A retire that found nothing means this request was never registered (an event-path approval, answered on
      // another surface): not an error, and not worth a line on every settle.
      return out || null;
    } catch (e) {
      this.onLog(`run ${j.id}: the transport's copy of approval ${id} could not be retired (${String((e && e.message) || e)})`);
      return null;
    }
  }

  // One approval event, told to whoever keeps the record. `type` is ask | answered | expired. The hook is optional
  // (a bare Jobs records nothing) and it can never break a turn: a throw is a log line, not a lost card.
  reportApproval(j, type, extra = {}) {
    if (!this.onApproval || !j) return;
    const a = extra.approval || j.approval;
    const key = this.approvalKey(j, a);
    if (!key) return;
    try {
      this.onApproval({ type, key, job: this.summary(j), approval: a ? { ...a } : null, ...extra });
    } catch (e) {
      this.onLog(`run ${j.id}: could not report the approval to the permission history (${String((e && e.message) || e)})`);
    }
  }

  // The gateway took an answer, so the box goes and the decision is recorded. ONE implementation for the POST's two
  // success paths and the same shape `approval.responded` leaves: the choice, what it was about, which prompt it
  // decided, and when.
  noteApprovalAnswered(j, choice, requestId = null) {
    const rid = String(requestId || j.approval?.requestId || "").trim() || null;
    const at = new Date().toISOString();
    const answered = j.approval;
    this.reportApproval(j, "answered", { choice: String(choice || ""), by: "reader", at });
    j.approvalDone = { choice: String(choice || ""), command: j.approval?.command || "", requestId: rid, at };
    j.approval = null;
    // The transport's copy collects the same verdict the run just took, so a plugin polling it stops waiting.
    this.retireRegisteredApproval(j, answered, { choice: String(choice || "deny"), why: "answered from the panel" });
    this.emit(j);
    return j.approvalDone;
  }

  // ---- a CUT's own question, on the approvals read --------------------------------------------------------------
  // THE DEFECT (queue row 1750, measured 2026-12-31 05:58-06:00). A cut whose checkout is not fresh raises a
  // permission record (lib/fresh-base.js `freshBaseForCut`) and parks its queue row on it. That record was drawn by
  // the board's remote-write box and by NOTHING ELSE: `GET /api/approvals` answered {"pending":[]} for a quarter of
  // an hour while three rows held values like rw_fresh_myb5khos_z26mba, so the reader was never asked and the cuts
  // never ran. A run waiting on a question the board does not draw is a silent refusal with extra steps.
  //
  // WHAT FIXES IT. Every question a cut raises is remembered here with the facts its card needs - its own words, the
  // two commits, the row it parked - and `cutAskCards` is what lib/approval-feed.js merges into the approvals read
  // under the SAME id the answer route already addresses. Nothing new to answer with: server.js `/api/approvals/answer`
  // falls through to `remoteWrites.answer` for an id that is neither a run's approval nor a transport record, and that
  // is the store holding this question.
  //
  // AND THE ABSENCE IS NAMED. `this.permissionStatus` is the read the queue's own `permission` hold uses (injected by
  // server.js from `permissionStateOf(remoteWrites.status(id))`). A record that is pending is a card; one that was
  // answered, denied or closed by its window is over; one that does not exist any more while the row it parked still
  // waits is a DEFECT - published as a notice that says so, so a later read cannot show a row that is merely waiting
  // on nothing.
  //
  // Bounded, because a long-lived panel raises many: the map is a bridge from a raise to its answer, so it keeps the
  // last few dozen and drops settled ones first.
  rememberCutAsk({
    card = "",
    kind = "fresh-base",
    project = "",
    checkout = "",
    branch = "",
    upstream = "",
    remote = "",
    baseSha = "",
    branchSha = "",
    behind = 0,
    ahead = 0,
    dirty = 0,
    files = [],
    why = "",
    title = "",
    question = "",
    description = "",
    choices = [],
    timeoutSeconds = null,
    deadline = 0,
    row = null,
    assistantId = null,
  } = {}) {
    const id = String(card || "").trim();
    if (!id) return null;
    const asks = this.cutAsks instanceof Map ? this.cutAsks : (this.cutAsks = new Map());
    const rowId = Number(row) > 0 ? Number(row) : null;
    // ONE QUESTION PER ROW AND KIND: a fresh raise replaces the one it supersedes, so a re-asked question cannot leave
    // two cards for one row on the read.
    for (const [key, rec] of [...asks]) {
      if (key === id) continue;
      if (rec.row && rowId && rec.row === rowId && rec.kind === kind && rec.project === project) asks.delete(key);
    }
    const record = {
      id,
      kind: String(kind || "fresh-base"),
      project: String(project || ""),
      checkout: String(checkout || ""),
      branch: String(branch || ""),
      upstream: String(upstream || ""),
      remote: String(remote || ""),
      baseSha: String(baseSha || "").trim().toLowerCase() || null,
      branchSha: String(branchSha || "").trim().toLowerCase() || null,
      behind: Number(behind) || 0,
      ahead: Number(ahead) || 0,
      dirty: Number(dirty) || 0,
      files: Array.isArray(files) ? files.map(String) : [],
      why: String(why || ""),
      title: String(title || "").trim() || `${project || "this project"}: a cut is waiting on a question`,
      question: String(question || "").trim(),
      description: String(description || "").trim(),
      choices: (Array.isArray(choices) && choices.length ? choices : FRESH_BASE_CHOICES).map(String),
      timeoutSeconds: Number(timeoutSeconds) > 0 ? Number(timeoutSeconds) : null,
      deadline: Number(deadline) > 0 ? Number(deadline) : 0,
      row: rowId,
      assistantId: String(assistantId || "").trim() || null,
      at: Date.now(),
    };
    asks.set(id, record);
    const KEEP = 24;
    if (asks.size > KEEP) {
      for (const key of [...asks.keys()]) {
        if (asks.size <= KEEP) break;
        asks.delete(key);
      }
    }
    return record;
  }

  /** The questions a restarted cut has answered, or that a later raise replaced: gone from the read in the same breath. */
  settleCutAsks({ project = "", row = null, why = "" } = {}) {
    const asks = this.cutAsks instanceof Map ? this.cutAsks : null;
    if (!asks || !asks.size) return 0;
    const rowId = Number(row) > 0 ? Number(row) : null;
    let gone = 0;
    for (const [id, rec] of [...asks]) {
      if (rowId && rec.row && rec.row !== rowId) continue;
      if (project && rec.project && rec.project !== project) continue;
      if (!rowId && !project) continue;
      asks.delete(id);
      gone += 1;
    }
    if (gone && why) this.onLog(`cut: ${gone} question${gone === 1 ? "" : "s"} settled (${why})`);
    return gone;
  }

  /** One cut question's own state, read through the same permission store the queue's hold reads. */
  cutAskStateOf(id) {
    const read =
      typeof this.permissionStatus === "function"
        ? (() => {
            try {
              return this.permissionStatus(String(id));
            } catch {
              return null;
            }
          })()
        : null;
    // Nobody to ask (a bare Jobs in a test or a tool): the record exists because this pass raised it, so it is live.
    if (!read || typeof read !== "object") return { known: false, pending: true, answered: false, withdrawn: false, why: "" };
    if (read.pending) return { known: true, pending: true, answered: false, withdrawn: false, why: "" };
    // A DECISION IS AN ANSWER: the record settled, the resume released the row, and the question is over. A record
    // with NO decision at all left the panel's board without anybody choosing anything - that is the withdrawal.
    if (read.by || read.choice) return { known: true, pending: false, answered: true, withdrawn: false, why: String(read.why || "") };
    return { known: true, pending: false, answered: false, withdrawn: true, why: String(read.why || "the permission record is gone") };
  }

  /** The card a live cut question draws on the approvals read, in the shape that read already carries. */
  cutAskCard(rec, clock) {
    const deadline = Number(rec.deadline) || 0;
    return {
      id: rec.id,
      requestId: rec.id,
      kind: rec.kind,
      // WHERE IT CAME FROM, for the row's own line: this panel asked it, not a run and not the CLI transport.
      surface: "panel question",
      asker: "panel",
      project: rec.project,
      worktree: rec.checkout,
      branch: rec.branch,
      remote: rec.remote,
      title: rec.title,
      command: rec.question,
      description: rec.description,
      allowed: rec.choices,
      choices: rec.choices,
      timeoutSeconds: rec.timeoutSeconds,
      deadline,
      remainingSeconds: deadline > 0 ? Math.max(0, Math.round((deadline - clock) / 1000)) : null,
      // NOT A RUN'S APPROVAL. The answer goes to this panel's own permission store, and a row that said "the answer
      // goes to the run" would name a run that does not exist - there is none until the cut is answered.
      runApproval: false,
      answerable: true,
      row: rec.row,
      card: rec.id,
      baseSha: rec.baseSha,
      branchSha: rec.branchSha,
    };
  }

  /** The notice a question leaves behind when its card is gone and the row it parked still waits: a defect, not a wait. */
  cutAskDefect(rec, why) {
    const row = Number(rec.row) > 0 ? Number(rec.row) : null;
    const name = rec.project || "this project";
    const asked = rec.kind === "turnover" ? "the new turnover branch question" : "the fresh-base question";
    const what = `${asked} for ${row ? `row #${row}` : "a cut"} (${rec.title})`;
    return {
      id: `defect:${rec.id}`,
      requestId: `defect:${rec.id}`,
      kind: "parked-without-card",
      surface: "panel question",
      asker: "panel",
      project: rec.project,
      worktree: rec.checkout,
      branch: rec.branch,
      title: `${name}: ${what} is not on the panel's board any more`,
      command: `permission ${rec.id} was raised by a cut and no longer exists in the panel's permission store`,
      description: [
        `${what} was raised and parked ${row ? `row #${row}` : "a cut"} on permission ${rec.id}${why ? `, and that record is gone (${why})` : ", and that record is gone"}.`,
        "nobody can answer it, so nothing was cut and nothing started - this is a defect, not a wait.",
        `re-issue the cut${row ? ` for row #${row}` : ""}: the SPAWN that raised it, or the row's own press. The checkout ${rec.checkout || "it named"} was not touched.`,
      ].join("\n"),
      // NOTHING TO PRESS: the question this notice is about no longer exists, so offering its three answers would
      // promise a write that cannot happen.
      allowed: [],
      choices: [],
      deadline: 0,
      remainingSeconds: null,
      runApproval: false,
      answerable: false,
      defect: true,
      row,
      card: rec.id,
    };
  }

  // Every question a cut raised that a person can still answer, plus a notice for every one whose card is gone. This
  // is what lib/approval-feed.js merges into GET /api/approvals and the snapshot's approvals pane.
  cutAskCards({ now = Date.now() } = {}) {
    const clock = Number(now) || Date.now();
    const asks = this.cutAsks instanceof Map ? this.cutAsks : null;
    if (!asks || !asks.size) return [];
    const out = [];
    for (const [id, rec] of [...asks]) {
      const state = this.cutAskStateOf(id);
      // ANSWERED: the record settled and its resume released the row. The card leaves the read at once rather than
      // outliving the question until its window expires.
      if (state.answered) {
        asks.delete(id);
        continue;
      }
      if (state.withdrawn) out.push(this.cutAskDefect(rec, state.why));
      else out.push(this.cutAskCard(rec, clock));
    }
    return out;
  }

  // Every approval a run is parked on right now, in the shape the permission history's live list reads. The CLI
  // transport's queue is a different feed and stays one; this is the run-mirrored half, and the header's button,
  // the popup count AND the approvals dock all carry it (the dock through lib/approval-feed.js, which is what the
  // snapshot and GET /api/approvals serve - row 1253). A deadline that has passed is not live: the gateway has
  // already denied it, whatever the 5 s sweep has had time to do.
  liveApprovals({ now = Date.now() } = {}) {
    const clock = Number(now) || Date.now();
    const out = [];
    for (const j of this.jobs.values()) {
      const a = j.approval;
      if (!a || a.gone) continue;
      const deadline = Number(a.deadline) || 0;
      if (deadline && clock >= deadline) continue;
      const key = this.approvalKey(j, a);
      if (!key) continue;
      const choices = (Array.isArray(a.choices) && a.choices.length ? a.choices : ["once", "deny"]).map(String);
      out.push({
        id: key,
        requestId: String(a.requestId || key),
        jobId: j.id || null,
        runId: j.runId || null,
        thread: j.thread || null,
        command: String(a.command || ""),
        description: String(a.policy || ""),
        patternKey: a.patternKey || "",
        choices,
        // The route reads `allowed` off a transport row; both spellings travel so one live list serves one loop.
        allowed: choices,
        timeoutSeconds: Number(a.timeoutSeconds) || null,
        deadline,
        // THE COUNTDOWN THE DOCK DRAWS, served with the record: seconds left at the instant this list was built. A
        // run dying at 600 s with no visible clock is the failure row 1253 exists to fix, and the page computes it
        // again from `deadline` so a repaint is never a stale number.
        remainingSeconds: deadline > 0 ? Math.max(0, Math.round((deadline - clock) / 1000)) : null,
        receivedAt: a.at || null,
        // Where the request came from, for the row: a run's own approval, not a host surface.
        surface: "gateway run",
        asker: "run",
        // `answerable` is the panel's own verdict: a record its reconcile has proved the gateway no longer holds is
        // drawn without choices (public/board/approvals.js), so the served row must not claim otherwise.
        answerable: a.answerable !== false,
        orphaned: false,
        runApproval: true,
      });
    }
    return out;
  }

  // The job parked on the approval the permission history knows by `key`, or null. The popup addresses one request
  // by that id and the answer belongs to the run that is parked on it - never to the transport's queue, which never
  // saw this request at all.
  approvalByKey(key) {
    const want = String(key || "").trim();
    if (!want) return null;
    for (const j of this.jobs.values()) {
      if (!j.approval) continue;
      // TWO IDS ADDRESS ONE REQUEST: the history key this panel wrote (`run:<run>:<at>`) and the gateway's own
      // prompt id, which is what a TRANSPORT record is keyed by (lib/approvals.js `present({request_id})`) and
      // what the asker polls for. An answer from the dock names either, and both belong to this job.
      if (this.approvalKey(j, j.approval) !== want && String(j.approval.requestId || "") !== want) continue;
      return { jobId: j.id, runId: j.runId || null, requestId: j.approval.requestId || null, approval: j.approval };
    }
    return null;
  }

  // A run that says it is waiting on an approval this card does not hold: the event never reached this panel (a
  // stream that dropped, a restart that re-attached the run without its park). The run's own `pending_controls`
  // entry IS the request, so the record and the box are rebuilt from it through the same door the event uses. No
  // prompt id, no card: the answer route addresses the request by that id, so a box built without one could only be
  // refused. The window is measured from adoption because `pending_controls` carries no start instant; a park the
  // gateway has already let go is withdrawn by `reconcileApprovals` on its next 5 s read.
  adoptParkedApproval(j, control) {
    if (!j || j.approval || !control) return false;
    const promptId = String(control.prompt_id || control.request_id || "").trim();
    if (!promptId) return false;
    // The reader already answered this exact prompt: the gateway can list the control for a moment after its POST,
    // and a box that reappears over a settled request is the phantom this path exists to avoid.
    if (String(j.approvalDone?.requestId || "") === promptId) return false;
    const seconds = this.approvalWindowSeconds();
    const at = Date.now();
    j.approval = {
      requestId: promptId,
      command: String(control.command || control.description || ""),
      choices: Array.isArray(control.choices) && control.choices.length ? control.choices.map(String) : ["once", "deny"],
      timeoutSeconds: seconds,
      at: new Date(at).toISOString(),
      deadline: at + seconds * 1000,
      adopted: true,
    };
    // A NEW request is a new park, exactly as the stream's own `approval.request` handler says.
    j.approvalDone = null;
    j.steerRefused = null;
    this.reportApproval(j, "ask");
    // AND IT IS REGISTERED LIVE, with its poll stamp (lib/approvals.js `present`, opts.asker "run"). A restart is
    // exactly the case that killed three runs: the run is still parked and the transport is still polling
    // `GET /api/approvals/<prompt id>` for the answer, but this process never saw the POST that made the record, so
    // the poll answered `unknown` and the card was drawn as an ORPHAN whose only affordance was Dismiss. Registering
    // it makes the asker's re-ask answer `pending` and the real choices answer through `jobs.approve`. A build with
    // no transport (a bare Jobs, a test) records the card alone.
    try {
      this.registerApproval?.(j, j.approval);
    } catch (e) {
      this.onLog(`run ${j.id}: the rebuilt approval could not be registered with the transport (${String((e && e.message) || e)})`);
    }
    this.push(j, {
      kind: "dim",
      text: "⇢ the gateway is holding an approval this panel never saw arrive - the card is rebuilt from the run's own pending control",
    });
    this.emit(j);
    return true;
  }

  // A RUN THAT HOLDS A CLARIFY PARK THE CARD DOES NOT HAVE (queue row 1748), the mirror of the approval rebuild
  // above and it exists for the same reason. `j.question` lives only while the prompt is parked and is NOT in the job
  // store (`lib/jobs/persist.js` keeps `questionDone`, never the live prompt), so a panel that restarts while a run
  // waits on a question comes back with a live card and no record of what it is waiting on. The history row is still
  // open, but `resolveCard` reads an open row whose turn holds no matching question as a LEFTOVER and draws it
  // closed - measured on this row's own restart: `clarify:t1:p1` read "closed" over a run the gateway still held
  // parked on that very prompt. The run's own `pending_controls` entry IS the request, so the card's question is
  // rebuilt from it and the row reads answerable again on the first read after the boot.
  //
  // The window is measured from adoption because a pending control carries no start instant, exactly as the approval
  // rebuild states: the gateway's own `clarify.settled`, the run's ending or the next status read withdraws a control
  // it no longer holds, and a card never invents a wait it cannot see.
  //
  // The HISTORY is left exactly as it stands: adoption puts the park back on the CARD. A row the store holds open is
  // the one the popup lists, a row it wrote closed keeps that word (queue row 1741's rule - a closed row is closed,
  // however live the run is), and only a store with no row for this prompt at all gets one written, because a card
  // the reader can answer must never be missing from the list it was asked from.
  adoptParkedQuestion(j, control, { emit = true } = {}) {
    if (!j || !control) return false;
    if (String(control.kind || "") !== "clarify") return false;
    // No prompt id, no card: the answer route addresses the gateway's prompt by that id, so a question rebuilt
    // without one could only be refused (the same rule `adoptParkedApproval` states).
    const promptId = String(control.prompt_id || control.request_id || control.id || "").trim();
    if (!promptId) return false;
    // The reader already answered this exact prompt: the gateway can list the control for a moment after its answer,
    // and a card that reappears over a settled question is the phantom this path exists to avoid.
    if (String(j.questionDone?.requestId || "") === promptId) return false;
    const key = `clarify:${j.id}:${promptId}`;
    const parked = j.question && typeof j.question === "object" ? j.question : null;
    if (parked && String(parked.key || "") === key) return false; // this card already holds it
    const pending = Array.isArray(j.questionsPending) ? j.questionsPending : [];
    if (pending.some((q) => q && String(q.key || "") === key)) return false; // already waiting its turn
    const at = Date.now();
    const stamp = new Date(at).toISOString();
    const fromControl = Number(control.timeout_s ?? control.timeout_seconds ?? control.timeoutSeconds);
    let windowSeconds = Number.isFinite(fromControl) && fromControl > 0 ? fromControl : 0;
    let windowFrom = windowSeconds ? "the gateway's own timeout_s for this prompt" : null;
    if (!windowSeconds && typeof this.clarifyWindow === "function") {
      try {
        const win = this.clarifyWindow();
        if (win && !win.unlimited && Number(win.seconds) > 0) {
          windowSeconds = Number(win.seconds);
          windowFrom = `the gateway's window for a clarify (${win.source || "config"})`;
        }
      } catch {
        /* no countdown is better than a wrong one */
      }
    }
    const deadline = windowSeconds ? at + windowSeconds * 1000 : null;
    const body = boundQuestion(clarifyText(control.question));
    const askedChoices = (Array.isArray(control.choices) ? control.choices : []).map(String).filter((c) => c.trim());
    const liftedRead = askedChoices.length || control.multi_select ? null : numberedChoices(body.text);
    const lifted = liftedRead
      ? { head: liftedRead.head, options: liftedRead.options, letters: liftedRead.options.map((_, i) => WAIT_LETTERS[i] || "") }
      : null;
    const shape = (() => {
      try {
        return checkChoices(askedChoices.length ? askedChoices : lifted ? lifted.options : []);
      } catch {
        return null;
      }
    })();
    const card = {
      key,
      requestId: promptId,
      question: body.text,
      questionChars: body.chars,
      questionCut: body.cut,
      choices: askedChoices,
      lifted,
      shape,
      // A pending control carries the links it was asked with, when its asker passed any; nothing is lifted out of the
      // prose here because the text is the gateway's copy of a question this panel never saw arrive.
      links: Array.isArray(control.links) ? control.links : [],
      context: resumeContextFor(j, { at: stamp }),
      multiSelect: Boolean(control.multi_select),
      base: questionBaseFor(j),
      timeoutSeconds: windowSeconds || null,
      deadline,
      windowFrom,
      at: stamp,
      reasks: 0,
      lastAskedAt: null,
      ownerAsk: this.ownerAskFor(j, { now: at, deadline }),
      // The mark the approval rebuild wears for the same reason: this record came from the run, not from an event
      // this panel heard.
      adopted: true,
    };
    if (parked) {
      // Two prompts of one call can be in flight together and `j.question` is one slot: the second waits, exactly as
      // a `clarify.request` that arrives while the card above is still open does.
      j.questionsPending = [...pending, card];
      this.noteQuestionAsked(j, card, { unshown: true });
      this.push(j, {
        kind: "dim",
        text: `⇢ the gateway is holding another question for this turn - it waits its turn (${j.questionsPending.length} waiting)`,
      });
      if (emit) this.emit(j);
      return true;
    }
    j.question = card;
    j.questionDone = null;
    openPark(j, "clarify", at);
    // The store's record is written only when it has none: adoption never rewrites a row the reader's list already
    // draws, and a row the store closed keeps the word it closed with.
    const known = typeof this.clarifyHistory?.find === "function" ? this.clarifyHistory.find(key) : null;
    if (!known) this.noteQuestionAsked(j, card);
    this.push(j, {
      kind: "dim",
      text: "⇢ the gateway is holding a question this panel never saw arrive - the card is rebuilt from the run's own pending control",
    });
    if (emit) this.emit(j);
    return true;
  }

  // EVERY wait on a person this board is holding, newest first: a clarify card and an approval, each with the
  // lettered options a one-character reply can name. The room the Matrix bridge talks in reads this instead of
  // walking the event shapes itself, which is what keeps "A" meaning the same option on both surfaces.
  waitingOnPerson() {
    const out = [];
    for (const j of this.list()) {
      for (const w of waitsOf(j)) out.push(w);
    }
    return out;
  }

  // The ONE answer the card draws its Steer control from and the route refuses with — the shared predicate in
  // public/core/steerable.js, so a parked run, a run past its last tool boundary and a run the gateway no longer has
  // never offer a control the gateway would refuse (docs/steer-refusal.md §1.7b).
  steerable(j) {
    const verdict = steerableOf(j);
    return { ...verdict, text: verdict.ok ? null : refusalText(verdict.why) };
  }

  // The generation alone, for callers that only need it.
  async executionGeneration(j) {
    return (await this.controlContext(j)).generation;
  }

  // Is an answer to this job's approval on its way to the gateway right now? Read by the single-flight fence
  // above and by the page's own ledger, so two copies of one box cannot spend two POSTs for one permission.
  approvalAnswerInFlight(id, requestId = null) {
    const held = this.approvalAnswers.get(String(id || ""));
    if (!held) return false;
    if (requestId && held.requestId && String(requestId) !== String(held.requestId)) return false;
    return true;
  }

  // Is an answer to this job's question on its way to the gateway right now? Read by the sentry so an
  // hourly re-ask cannot land between the reader's press and the gateway's acknowledgement. A `requestId`
  // narrows the answer to the prompt it was asked about; a different prompt is not held by this one.
  questionAnswerInFlight(id, requestId = null) {
    const held = this.questionAnswers.get(String(id || ""));
    if (!held) return false;
    if (requestId && held.requestId && String(requestId) !== String(held.requestId)) return false;
    return true;
  }

  // ---- asking a reader again ----------------------------------------------------------------------
  // A parked question is the one state on this board nothing else will move: the run emits no events,
  // no turn ends, and the card looks exactly as it did an hour ago. The sentry re-asks on its own clock
  // (lib/assistant.js) and lands here — which bumps the count on the record the question ALREADY has.
  //
  // No POST goes to the gateway, deliberately: the run is still parked on that same prompt, and posting
  // a question again is a second question, not a reminder. What changes is the panel's own entry — the
  // card says it has been asked again, and the count rides on the record the alert, the room message and
  // the HUMAN rotation all read, so one question can never become two rows.
  //
  // Refuses (null) when the job has moved on: the question was answered, withdrawn with the turn, or a
  // different prompt is parked now. A re-ask is about ONE prompt id.
  reaskQuestion(id, requestId = null) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.question) return null;
    if (this.questionAnswerInFlight(j.id, requestId || j.question.requestId)) return null;
    if (requestId && j.question.requestId && String(requestId) !== String(j.question.requestId)) return null;
    const now = Date.now();
    const reasks = (Number(j.question.reasks) || 0) + 1;
    const since = Date.parse(j.question.at || j.startedAt || "") || now;
    j.question = {
      ...j.question,
      reasks,
      lastAskedAt: new Date(now).toISOString(),
      // The key never moves. It is the one field that makes this a single entry everywhere.
      key: j.question.key || `clarify:${j.id}:${j.question.requestId || j.question.at || ""}`,
    };
    const waited = Math.max(0, now - since);
    this.push(j, {
      kind: "dim",
      text: `⇢ asked again — still unanswered after ${fmtWait(waited)}, the run is parked on this question${reasks > 1 ? ` (asked again ${reasks}× now)` : ""}`,
    });
    this.emit(j);
    return this.summary(j);
  }

  // ---- handing a parked card to its owner ---------------------------------------------------------
  //
  // The reader's press, not the panel's idea. A worker's card goes to the assistant that owns the asking run; an
  // assistant's own card goes UP to the director (lib/clarify-owner.js `ownerRoute`). Everything here is written
  // from the act: the record on `j.question.ownerAsk`, the journal line, the history row, and the message the
  // assistant wakes to. The WAKE itself is the Assistant's (`handClarifyToOwner`), because the wake queue belongs
  // to it; this half owns the record so a route, a sweep and a test all read the same one.

  /** The hand-off a card is RAISED with. Total: a throw here must never be a card that does not reach the reader. */
  ownerAskFor(j, { now = Date.now(), deadline = null } = {}) {
    if (typeof this.clarifyOwnerFor !== "function") return null;
    try {
      const route = this.clarifyOwnerFor(j);
      if (!route) return null;
      const record = ownerAskOpen({ route, window: ownerWindow({ now, deadline }) });
      return { ...record, line: ownerAskLine(record) };
    } catch {
      return null;
    }
  }

  /**
   * Hand this card to its owner. Returns the record and the message the owner must read, or a refusal by name.
   *
   * IDEMPOTENT ON THE PROMPT: a second press for the same open prompt answers the record that is already there and
   * sends no second wake. The reader's own answer is never blocked by this; it wins the same single flight it always
   * did, and the owner's later ANSWER is refused with the reason.
   */
  askOwner(id, { requestId = null, by = "reader", at = Date.now() } = {}) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.question) return { ok: false, code: "question_gone", error: "that card is no longer waiting for an answer" };
    const q = j.question;
    if (requestId && q.requestId && String(requestId) !== String(q.requestId)) {
      return { ok: false, code: "question_gone", error: "that is a different question; this card has moved on" };
    }
    if (this.questionAnswerInFlight(j.id, q.requestId || null)) {
      return { ok: false, code: "answer_in_flight", error: "an answer for this card is already on its way, so it cannot be handed on" };
    }
    if (q.ownerAsk?.state === "asked") {
      return { ok: true, already: true, ownerAsk: q.ownerAsk, job: this.summary(j) };
    }
    const route = typeof this.clarifyOwnerFor === "function" ? this.clarifyOwnerFor(j) : null;
    if (!route || !route.offered) {
      return { ok: false, code: "no_owner", error: (route && route.why) || "this panel has no assistant to ask" };
    }
    const win = ownerWindow({ now: at, deadline: q.deadline });
    if (!win.offered) return { ok: false, code: "window_too_short", error: win.why };
    const open = ownerAskOpen({ route, window: win });
    const ownerAsk = {
      ...open,
      state: "asked",
      at: new Date(at).toISOString(),
      until: win.until,
      why: `the reader asked ${route.ownerName} to decide, before ${new Date(win.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      askedBy: String(by || "reader"),
    };
    ownerAsk.line = ownerAskLine(ownerAsk);
    q.ownerAsk = ownerAsk;
    this.clarifyHistory?.owner(q.key, { ownerAsk });
    const names = this.historyNamesFor(j);
    this.push(j, { kind: "dim", text: `⇢ handed to ${route.ownerName}, who decides: ${ownerAsk.line}` });
    this.onLog(`run ${j.id}: clarify card handed to ${route.ownerName} until ${new Date(win.until).toISOString()}`);
    this.emit(j);
    const message = ownerAskMessage({
      jobId: j.id,
      question: q.question,
      // The count that rides with a cut question: the owner reads the same bounded text the card carries, and the
      // message says the cut by name instead of claiming a verbatim quote of a body the panel did not keep whole.
      questionChars: q.questionChars,
      questionCut: q.questionCut,
      choices: q.choices,
      thread: j.thread,
      tree: names.tree || jobTreePath(j) || "",
      branch: j.branch || "",
      ownerName: route.ownerName,
      until: win.until,
    });
    return { ok: true, ownerAsk, message, job: this.summary(j) };
  }

  /** The card was taken back, or the wake never left. Written by the reader's press and by the assistant's refusal. */
  returnOwnerAsk(id, { by = "reader", why = "", at = Date.now() } = {}) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.question) return { ok: false, code: "question_gone", error: "that card is no longer waiting for an answer" };
    const q = j.question;
    if (q.ownerAsk?.state !== "asked") {
      return { ok: false, code: "not_asked", error: "this card is not with an owner, so there is nothing to take back" };
    }
    const ownerAsk = {
      ...q.ownerAsk,
      state: "returned",
      why: String(why || `taken back by the ${by === "reader" ? "reader" : String(by)} at ${new Date(at).toISOString()}`),
      decidedWhy: String(why || ""),
      returnedAt: new Date(at).toISOString(),
    };
    ownerAsk.line = ownerAskLine(ownerAsk);
    q.ownerAsk = ownerAsk;
    this.clarifyHistory?.owner(q.key, { ownerAsk });
    this.push(j, { kind: "dim", text: `⇢ ${ownerAsk.line}` });
    this.emit(j);
    return { ok: true, ownerAsk, job: this.summary(j) };
  }

  /**
   * The cap. A card handed to an owner comes back to the reader at its stated `until`, and this sweep is what makes
   * that true across every copy of the card and across a page that was never open. Pure decision in
   * lib/clarify-owner.js `ownerAskSettle`; this method only writes what it answers.
   */
  sweepOwnerAsks(now = Date.now()) {
    let changed = 0;
    for (const j of this.jobs.values()) {
      const q = j.question;
      if (!q?.ownerAsk || q.ownerAsk.state !== "asked") continue;
      const verdict = ownerAskSettle({
        ownerAsk: q.ownerAsk,
        now,
        deadline: q.deadline,
        answerInFlight: this.questionAnswerInFlight(j.id, q.requestId || null),
      });
      if (!verdict.changed) continue;
      const ownerAsk = { ...q.ownerAsk, state: verdict.state, why: verdict.why, line: verdict.line, returnedAt: new Date(now).toISOString() };
      q.ownerAsk = ownerAsk;
      this.clarifyHistory?.owner(q.key, { ownerAsk });
      this.push(j, { kind: "dim", text: `⇢ ${verdict.line}` });
      this.onLog(`run ${j.id}: ${verdict.why}`);
      this.emit(j);
      changed += 1;
    }
    return changed;
  }

  // The box collapses the moment the POST is accepted; the stream's `clarify.settled` only confirms it, and
  // it must not overwrite the answer that was actually sent.
  //
  // "Accepted by the route" is not "delivered to the turn": a run that has already ENDED still accepts the
  // answer on a gateway whose clarify route resolves the prompt without a live waiter, and writing `answered`
  // there told the reader a decision had been taken by a turn that could never read it. `ctx.status` is the
  // run's own status (from the pre-POST read, or the POST's `status`); when it is terminal the answer is
  // undelivered, the question stays, and the card says so. A live or unknown status keeps the old behaviour.
  //
  // The three names a history row carries, read from the job at the moment it asks. `agent` is what the reader calls
  // this run's card; `tree` is the directory name rather than a 6-character tag, because the reader has to recognise
  // the tree at a glance and a tag they have never seen is not a name.
  historyNamesFor(j) {
    const treePath = (typeof jobTreePath === "function" ? jobTreePath(j) : "") || j.worktreePath || j.cwd || "";
    const base = treePath ? path.basename(String(treePath).replace(/[\\/]+$/, "")) : "";
    const agent = j.title || j.label || this.labelFor?.(j.thread) || this.sessionInfoFor?.(j.thread)?.title || j.thread || "an agent";
    const assistantId = j.assistantId || this.assistantIdForThread?.(j.thread) || null;
    return {
      agent: String(agent || "").trim(),
      tree: String(j.worktree || base || j.branch || "").trim(),
      treePath: String(treePath || ""),
      project: j.project || j.projectName || (j.projectPath ? path.basename(String(j.projectPath)) : "") || "",
      assistantId,
      assistantName: assistantId ? this.assistantNameFor?.(assistantId) || "" : "",
    };
  }

  // Write the question the panel just asked into the durable history (lib/clarify-history.js). Called from the
  // `clarify.request` seam, once per prompt; a re-ask updates the same record because the key is the prompt's own.
  //
  // `q` is the prompt record to write, not always `j.question`: a question queued behind the card on screen is not
  // on `j.question` yet, and its row has to exist from the moment the run asked, with its own ask time and its own
  // deadline. `unshown` marks exactly that state (see `ClarifyHistory.shown`); a parked question is never marked,
  // so a single-question card writes the row it always wrote.
  noteQuestionAsked(j, q = j?.question, { unshown = false } = {}) {
    if (!q || !this.clarifyHistory) return null;
    const names = this.historyNamesFor(j);
    const entry = this.clarifyHistory.ask({
      key: q.key,
      requestId: q.requestId,
      jobId: j.id,
      thread: j.thread,
      agent: names.agent,
      tree: names.tree,
      treePath: names.treePath,
      project: names.project,
      assistantId: names.assistantId,
      assistantName: names.assistantName,
      question: q.question,
      choices: q.choices,
      // The shape verdict travels with the question: the popup counts cards that offered four directions, and the
      // count is only honest if the record carries the same verdict the card drew.
      shape: q.shape,
      multiSelect: q.multiSelect,
      links: q.links,
      base: q.base,
      // What a late answer must carry, stored with the question rather than rebuilt from the run: the popup and a
      // reader landing on an old row are exactly the audience that will need it after the turn is gone.
      context: q.context || null,
      askedAt: q.at,
      deadline: q.deadline,
      timeoutSeconds: q.timeoutSeconds,
      reasks: q.reasks || 0,
      ownerAsk: q.ownerAsk || null,
      // True only for a question waiting behind the card; absent for the one being drawn.
      unshown: unshown === true,
    });
    // A question the reader is LOOKING AT has presented every file it names, so the deliverables list learns about
    // them now. A question still queued behind another one (`unshown`) has drawn nothing yet and is handled when it
    // reaches the card, in `promotePendingQuestion`.
    if (entry && !unshown) this.noteClarifyDeliverable(entry, j);
    return entry;
  }

  /**
   * The files a clarify card presents are DELIVERABLES, and they are recorded with the card's own identity. A report
   * handed over on a question with `links` never passed through a DELIVER line, so without this the reader cannot find
   * it in the deliverables list at all - which is the gap the reader reported, and the reason a marker alone could not
   * close it. `Deliverables.adoptClarify` owns the rule: an exact resolved path, never a title, and a row whose file is
   * not on disk is skipped rather than invented.
   *
   * It is called at three moments, all of them the card's: when it is asked, when a queued question reaches the card,
   * and when it is answered. The last one is what catches a link whose file was written after the question, and it is
   * a no-op when the ask already recorded the row. A store that throws must not take the question with it, so every
   * call is guarded; a refused path is the store's own return value, not an error on the reader's card.
   */
  noteClarifyDeliverable(entry, j = null) {
    if (!this.deliverables || !entry) return null;
    try {
      return this.deliverables.adoptClarify({
        key: entry.key,
        seq: entry.seq,
        askedAt: entry.askedAt,
        question: entry.question,
        links: entry.links,
        // The documents this turn was handed are drawn on the same card, so they are presented the same way.
        attachments: j?.attachments,
        base: entry.base,
        job: j || {},
        treePath: entry.treePath,
        project: entry.project,
        agent: entry.agent,
        thread: entry.thread,
        jobId: entry.jobId,
      });
    } catch (e) {
      try {
        this.onLog?.(`clarify: could not record the files card ${entry.key || entry.seq} presented (${String((e && e.message) || e)})`);
      } catch {
        /* a log that throws is still not the question's problem */
      }
      return null;
    }
  }


  /**
   * Put the NEXT question of this turn's call on the card.
   *
   * A question that arrived while the card was parked on an earlier one was held on `j.questionsPending` rather
   * than written over (`consume`, the `clarify.request` branch). Answering the parked one does not end the call:
   * the gateway has already published the next prompt, its own deadline is still running, and the reader has had no
   * chance to see it. So the answer path hands the card to it, in its own arrival order, and its history row stops
   * saying it was never shown.
   *
   * Deadlines are NOT re-based: the promoted question keeps the deadline it arrived with, because that is the window
   * the gateway is actually enforcing. A card promoted 20 s late draws the 280 s it really has.
   */
  promotePendingQuestion(j) {
    const list = Array.isArray(j?.questionsPending) ? j.questionsPending : [];
    if (!list.length) return null;
    const next = list[0];
    const rest = list.slice(1);
    if (rest.length) j.questionsPending = rest;
    else delete j.questionsPending;
    j.question = next;
    j.questionDone = null;
    // On the card now: the row loses `unshown`, so whatever closes it later is about a question the reader saw.
    this.clarifyHistory?.shown(next.key);
    // It is on screen, so the files it presents are on screen too: the deliverables list learns them here, which is
    // why a queued card is skipped at ask time.
    const row = this.clarifyHistory?.find?.(next.key);
    if (row) this.noteClarifyDeliverable(row, j);
    this.push(j, {
      kind: "dim",
      text: `⇢ the next question from this turn is up${rest.length ? ` (${rest.length} still waiting)` : ""}`,
    });
    return next;
  }

  /**
   * The wait is over for this turn: any question still queued behind the card can never be drawn, and the honest
   * word for it is "unasked", never "closed unanswered". Written here, from the act, so the history does not have
   * to guess from a job whose question has already gone.
   */
  closePendingQuestions(j, { at = new Date().toISOString() } = {}) {
    const list = Array.isArray(j?.questionsPending) ? j.questionsPending : [];
    if (!list.length) return 0;
    let closed = 0;
    for (const q of list) {
      if (!q || !q.key) continue;
      const context = q.context ? { ...q.context, ended: resumeEndingFor(j, { why: "unasked", at }) } : null;
      this.clarifyHistory?.closed(q.key, { why: "unasked", at, context });
      closed += 1;
    }
    delete j.questionsPending;
    if (closed) {
      this.push(j, {
        kind: "dim",
        text: `⇢ ${closed} question${closed === 1 ? "" : "s"} from this turn ${closed === 1 ? "was" : "were"} never put on the card - recorded as unasked, not unanswered`,
      });
    }
    return closed;
  }

  // Close the question a turn is parked on, with no answer from this panel, and record WHY. `questionDone` is the
  // card's one line; the history is the list the header's Clarify popup reads, and it must be able to say
  // "cancelled after 16m" instead of showing a grey row that looks answered.
  //
  // WHAT WAS ASKED OUTLIVES THE WAIT. `j.question` is nulled below, so `questionDone` is the only copy left on the
  // job - and a reader told "closed without an answer" with no question beside it cannot tell what it was about, or
  // which of three choices the agent had offered when the window ran out. A card that times out is a trace, not a
  // vanish: the question, the choices, when it was asked and the reason it closed all ride here (queue row #277).
  closeQuestion(j, { why = "", at = new Date().toISOString() } = {}) {
    const q = j?.question;
    if (!q) return null;
    // The KEY outlives the prompt here, on the card's one line. A reader can still press Answer on a card whose run
    // ended (it is delivered as a reply), and by then `j.question` is gone; without the key on `questionDone` the
    // answer had nowhere to be written and the history kept calling an answered question "closed unanswered".
    const reason = why || closedWhyFor({ deadline: q.deadline, status: j.status || "", at: Date.parse(at) || Date.now() });
    // HOW THE RUN ENDED travels with the question. A late answer is answered from this record, and the reader's
    // decision says it must say whether the run had ended and with what last word. Written at the close because the
    // close is the moment both facts are true, and kept because `questionDone` is what survives the turn.
    const context = q.context ? { ...q.context, ended: resumeEndingFor(j, { why: reason, at }) } : null;
    j.questionDone = {
      ...(j.questionDone || { answer: "", at, closed: true }),
      key: q.key || null,
      // THE GATEWAY'S OWN PROMPT ID, in the same form the clarify store row carries it (queue row 1106). The
      // console folds a store copy against the turn that drew it by this id; before this field the id survived
      // only inside the key above, so the turn's copy answered `clarify:<job>:<id>` while the store's answered
      // `<id>`, and both copies were drawn. Additive: one more field, and no reader of `questionDone` loses one.
      requestId: q.requestId || null,
      // The asking turn's own identity outlives the prompt (queue row 927): a card answered after its turn ended
      // must still be able to say which turn asked, and the digest above starts with it.
      jobId: String(j.id || "") || null,
      thread: j.thread || null,
      context,
      closed: true,
      why: reason,
      question: String(q.question || ""),
      // The bound's own count rides with the dead card too: it draws the same question text, so it has to be able
      // to say that text was cut rather than let an 8000-character trace stand for the whole one.
      questionChars: Math.max(0, Number(q.questionChars) || String(q.question || "").length),
      questionCut: Math.max(0, Number(q.questionCut) || 0),
      choices: (Array.isArray(q.choices) ? q.choices : []).map(String),
      askedAt: q.at || null,
      // A card that was with an owner when it closed keeps the record: who held it, until when, and the fact that the
      // close was not that owner's answer. The card's one line can then say it, instead of looking like a decision.
      ownerAsk: q.ownerAsk
        ? {
            ...q.ownerAsk,
            state: "returned",
            why: q.ownerAsk.state === "asked" ? "the card closed while it was with the owner, so nothing was decided" : q.ownerAsk.why,
            closedAt: at,
          }
        : null,
    };
    this.clarifyHistory?.closed(q.key, {
      why: reason,
      at,
      context,
    });
    j.question = null;
    // The parked card is gone with the turn, so a question still queued behind it can never be drawn: it closes as
    // unasked, with its own ask and close stamps, rather than waiting for a later history read to guess.
    this.closePendingQuestions(j, { at });
    return j.questionDone;
  }

  /**
   * WHICH history row a job's question lives in. `j.question` exists only while the prompt is parked: the moment it
   * settles, the record keeps `questionDone` and nothing else. From this build `questionDone` carries `key`, so a
   * question answered after its card collapsed can still be written to the right row. A job settled by an older
   * build has neither copy, and the store's own `clarify:<job id>:` rows are the last resort - only when exactly
   * ONE of them is still unanswered, because a turn that asked twice must not have one question's answer written
   * onto the other.
   */
  clarifyKeyFor(j = {}, preferred = "") {
    const direct = String(preferred || j?.question?.key || j?.questionDone?.key || "").trim();
    if (direct) return direct;
    const id = String(j?.id || "").trim();
    if (!id) return "";
    const rows = (this.clarifyHistory?.list?.().entries || []).filter(
      (e) => String(e.key || "").startsWith(`clarify:${id}:`) && String(e.status) !== "answered",
    );
    return rows.length === 1 ? String(rows[0].key || "") : "";
  }

  noteAnswered(j, shown, ctx = {}) {
    const ended = endedRunWord(ctx);
    if (ended) return this.noteUndelivered(j, ended, { answer: shown });
    // WHICH CARD THIS ANSWER BELONGS TO, read before anything is written. `ctx.key` is captured by
    // `answerQuestion` BEFORE it posts (lib/jobs/control.js), because the gateway can settle the prompt while the
    // POST is in flight. `parkedKey` is what the card is drawing NOW - and while the POST is in flight the gateway
    // may already have published the NEXT question of the same call, which is a different prompt on the same job.
    const key = this.clarifyKeyFor(j, ctx.key);
    const parkedKey = j.question && typeof j.question === "object" ? String(j.question.key || "") : "";
    const answeredCard = !parkedKey || !key || parkedKey === String(key);
    this.push(j, { kind: "dim", text: `⇢ answered the agent's question: ${String(shown).slice(0, 240)}` });
    // THE KEY IS READ BEFORE THE PROMPT CAN GO. The gateway publishes `clarify.settled` the moment it takes an
    // answer, and that branch closes the prompt and nulls `j.question`; when it lands before this call (measured on
    // this board: the close at 04:01:29.771Z, the answer at 04:01:29.877Z) a key read here alone was gone, the
    // history was never updated, and the popup kept telling the reader "closed unanswered" about a question they
    // had just answered. `ctx.key` is captured by `answerQuestion` BEFORE it posts; `questionDone.key` is the same
    // prompt's record from the settle.
    const at = new Date().toISOString();
    // The history records WHAT was chosen, WHO chose it and WHEN, from this call: the panel's own box, the other copy
    // of it, or the reply path that reaches the same method. `j.questionDone` is the only surviving copy of the
    // answer once `j.question` goes, so it carries the row's key as well as the answer.
    //
    // THE HAND-OFF IS PART OF WHO DECIDED. A card the reader had handed to an owner is answered by that owner
    // (`ctx.via === "owner"`) or by the reader while the owner was deciding; both are written down, because a later
    // reader asking "who decided this, and why" has only this record to read.
    const handoff = (answeredCard ? j.question?.ownerAsk : null) || j.questionDone?.ownerAsk || null;
    const ownerDone = handoff
      ? {
          ...handoff,
          state: "answered",
          decidedBy: String(ctx.by || "reader"),
          decidedWhy:
            ctx.via === "owner"
              ? `the reader asked ${handoff.name || "the owner"} to decide, and it did`
              : `the reader answered the card while ${handoff.name || "the owner"} had it`,
          answeredAt: at,
        }
      : j.questionDone?.ownerAsk || null;
    const keptContext = (answeredCard ? j.question?.context : null) || ctx.context || j.questionDone?.context || null;
    j.questionDone = {
      answer: String(shown),
      at,
      key: key || null,
      by: ctx.by || "reader",
      ownerAsk: ownerDone,
      // The asking turn and what it was working on stay on the card after an answer too: a reader can re-open the
      // row, and the next late answer on this thread reads the same record. The turn id is the one fact a resume
      // cannot be written without, so it is written on every shape of `questionDone`.
      jobId: String(j.id || "") || null,
      thread: j.thread || null,
      context: keptContext,
    };
    this.clarifyHistory?.answered(key, { answer: shown, by: ctx.by || "reader", at, via: ctx.via || "" });
    // The card was answered, so its files were presented to the end of their life: a link whose report only appeared
    // after the question is recorded here (the ask's own pass found no file then). A second pass is a no-op.
    const answeredCardRow = key ? this.clarifyHistory?.find?.(key) : null;
    if (answeredCardRow) this.noteClarifyDeliverable(answeredCardRow, j);
    // `keptContext` above reads the CARD's context, which is this answer's own question only while the card is
    // still drawing it. A later question of the same call may already be parked here; its digest belongs to its
    // own row, not to this answer's.
    if (answeredCard) {
      j.question = null;
      // The answer did not end the call: the gateway has already published the next question, and the reader has
      // not seen it. Hand the card to it rather than leaving a hole where a card was.
      this.promotePendingQuestion(j);
    }
    // ELSE: THE CARD ON SCREEN IS NOT THE ONE THIS ANSWER BELONGS TO, so it stays exactly where it is. Clearing
    // `j.question` unconditionally here is what wiped the second question of a two-question call before it was ever
    // drawn (turn f139a143, 2026-12-14: the second request landed 125 ms before the first answer was written down,
    // and the history then called that question "the turn moved past this question"). The answered question's
    // record is written above; the parked one is the reader's next card.
    this.emit(j);
    return { ok: true, runId: j.runId, answer: shown };
  }

  // An answer that reached the gateway and not the turn. The question is left in place on purpose: the reader's
  // decision was not taken, and collapsing the box would read as though it had been. The sweep settles the job —
  // and closes the question with it — on the run's own terminal status, one tick later.
  noteUndelivered(j, runStatus, { answer = "" } = {}) {
    const word = String(runStatus || "").trim() || "ended";
    const error = `the run had already ended (${word}) — the answer was not delivered`;
    this.push(j, { kind: "dim", text: `⇢ ${error}` });
    this.onLog(`run ${j.id}: clarify answer undelivered — the gateway says run ${j.runId} is ${word}`);
    this.emit(j);
    return { ok: false, undelivered: true, code: "run_ended", runStatus: word, runId: j.runId, answer, error };
  }

  // ---- conversation plumbing -----------------------------------------------------------
  // The first turn of a conversation (its cwd, model are the defaults for replies).
  firstOfThread(thread) {
    if (!thread) return null;
    return [...this.jobs.values()].filter((j) => j.thread === thread).sort((a, b) => (a.turn || 1) - (b.turn || 1))[0] || null;
  }

  // The card that speaks for a thread's session: the one STARTED last. Deliberately not the highest `turn`:
  // a turn number is `siblings.length + 1` in `create()`, so it REPEATS as the store prunes a thread's older
  // cards (KEEP_JOBS), and the live board held a turn 16 from 19:01 beside the turn 13 that failed at 19:23.
  // Ordering by `turn` read the older card, `lostSessionOf` found nothing lost, and the next turn walked back
  // into the session the gateway had fenced — six turns on three assistant sessions, 19:18-19:40 on 2026-11-06.
  newestCard(list = []) {
    return (
      [...(list || [])]
        .filter(Boolean)
        .sort((a, b) => {
          const one = String(a.startedAt || "");
          const two = String(b.startedAt || "");
          return one === two ? String(a.endedAt || "").localeCompare(String(b.endedAt || "")) : one.localeCompare(two);
        })
        .pop() || null
    );
  }

  // The gateway SESSION a thread's next turn continues: the newest session this thread opened. Usually the thread
  // id itself, because the first turn posted to it. A repair that had to replace a lost session becomes the
  // thread's session for every turn after it — continuing the original id there would walk back into the fence
  // the repair just stepped out of.
  sessionFor(siblings = []) {
    const withSession = (siblings || []).filter((j) => j && j.sessionId);
    if (!withSession.length) return null;
    const newest = this.newestCard(withSession);
    return String(newest.sessionId) || null;
  }

  // Has the gateway lost the session this thread would continue? Two answers name the same wedge, and both mean
  // "open a new session", never "re-send to this one":
  //   * a settled turn on that session whose run ended on the gateway's own `unknown_execution`;
  //   * a run id the gateway still answers `queued` with no `execution_generation` — admitted behind a fence and
  //     never claimed, so nothing will ever start it.
  // A run that merely timed out, crashed, or was killed by the panel cap is NOT this: its session is healthy, and
  // the retry continues it, which is the whole point of the reply path. So is a probe that cannot answer (a 404, a
  // transport failure): no verdict is not evidence, and the turn continues as it always did.
  async lostSessionOf(siblings = [], sessionId = null) {
    const session = String(sessionId || "");
    if (!session) return null;
    const onSession = (siblings || []).filter((j) => j && String(j.sessionId || j.thread) === session);
    // A turn already running on this session is proof the gateway is claiming it: whatever an OLDER turn ended on,
    // nothing is replaced while a live one is using the session.
    if (onSession.some((j) => isLiveJobStatus(j.status))) return null;
    const settled = onSession.filter((j) => j.runId);
    if (!settled.length) return null;
    // The newest settled turn is the one that speaks for the session: an older turn's fate was already answered by
    // whatever repair followed it. "Newest" is the clock, not the turn number — see `newestCard`.
    const newest = this.newestCard(settled);
    if (String(newest.error || "").includes(LOST_SESSION_CODE)) {
      return { why: `run ${newest.runId} ended ${LOST_SESSION_CODE}`, runId: String(newest.runId) };
    }
    const probe = await this.runProbe(newest);
    const run = probe && probe.known === true ? probe.run : null;
    if (!run) return null;
    if (String(run.status || "") === "queued" && run.execution_generation == null) {
      return { why: `run ${newest.runId} is queued with no execution generation`, runId: String(newest.runId) };
    }
    return null;
  }

  // Where each agent is actually working, for the panel's own row <-> agent mapping.
  // Hermes' own title and last-use time for a thread, both null when the session has no row.
  sessionInfoFor(thread) {
    if (!thread) return { title: null, at: null };
    try {
      const dbPath = path.join(hermesHome(), "state.db");
      const hit = sessionIndex({ dbPath }).get(thread) || null;
      if (hit?.title) return hit;
      // Hermes names a session a moment after its first turn starts. A 60s index cache is long enough for a card
      // created here to spend its whole life titleless, so ask again on a short cache while the answer is "". The
      // rebuild is one query over every session on a connection that is already open; 15s keeps it off the 3s
      // snapshot path while a new card still gets its name promptly.
      return sessionIndex({ dbPath, maxAgeMs: 15_000 }).get(thread) || { title: null, at: null };
    } catch {
      return { title: null, at: null };
    }
  }

  // Threads the panel actually executed a turn in. A card that merely owns a session the panel did NOT
  // start — one it revived or adopted — does not make that session panel-owned: it is still an external
  // Hermes session, and the row has to keep reporting it as `⧉ hermes`/`n hermes`.
  panelRunThreads() {
    const out = new Set();
    for (const j of this.jobs.values()) if (j.runId && j.thread) out.add(j.thread);
    return out;
  }

  agentPaths() {
    const map = new Map();
    const add = (p, j) => {
      if (!p) return;
      const key = String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const cur = map.get(key) || { running: 0, total: 0, threads: [], ids: [] };
      if (cur.ids.includes(j.id)) return; // ownerPath and worktreePath are usually the same tree
      cur.ids.push(j.id);
      cur.total += 1;
      if (isLiveJobStatus(j.status)) cur.running += 1;
      if (!cur.threads.includes(j.thread)) cur.threads.push(j.thread);
      map.set(key, cur);
    };
    for (const j of this.jobs.values()) {
      // The tree the run's work is in (lib/job-trees.js): the panel's chip must sit on the tree the agent is in, not
      // on the checkout that contains it — a card mis-attached to the parent used to light the reader's own row.
      const tree = jobTreePath(j);
      if (tree) add(tree, j);
      else if (j.existing || j.reply) add(j.cwd, j);
      if (j.worktreePath) add(j.worktreePath, j);
    }
    return map;
  }

  // Move an agent (every turn of its thread) under a worktree, or back to unattached with null.
  setOwner(thread, ownerPath) {
    const mine = [...this.jobs.values()].filter((j) => j.thread === thread);
    if (!mine.length) return { ok: false, error: "unknown thread", turns: 0 };
    const norm = ownerPath ? String(ownerPath).replace(/\\/g, "/").replace(/\/+$/, "") : null;
    for (const j of mine) {
      j.ownerPath = norm;
      j.ownerPending = false;
    }
    this.schedulePersist();
    this.emit(mine[mine.length - 1]);
    return { ok: true, ownerPath: norm, turns: mine.length };
  }

  clearFinished() {
    // A CARD THE RUN LEDGER STILL HOLDS IS NOT FINISHED, whatever its status says (queue row 1265). A card rebuilt
    // from the ledger is `unknown` until the gateway answers, so a clear pressed in that window used to drop the one
    // record naming a run that is still executing - the panel's list losing the run again, in the one process that
    // has no boot to rebuild it. The ledger is the authority on whether a run is still held; a card whose run it no
    // longer carries is cleared exactly as before.
    for (const [id, j] of [...this.jobs]) {
      if (j.status === "running") continue;
      if (this.runLedger.entryFor(j.runId)) continue;
      this.jobs.delete(id);
      this.revision += 1;
    }
    this.schedulePersist();
  }

  // Forget ONE conversation: every turn of its thread, provided none of them is still running.
  // This drops the panel's record (and the transcript it persisted); the worktree and branch the
  // agent made are untouched — they are git's business, not the panel's.
  clearThread(thread) {
    const mine = [...this.jobs.values()].filter((j) => j.thread === thread);
    const running = mine.filter((j) => isLiveJobStatus(j.status));
    // THE SAME GUARD FOR A RUN THE STORE CANNOT SEE (queue row 1265): a card the ledger still holds is a run the
    // gateway may be executing, and clearing its thread would take the last record of it out of the panel's list.
    // It is reported as `held` rather than `running`, because `unknown` is exactly "nobody has asked yet".
    const held = mine.filter((j) => !isLiveJobStatus(j.status) && this.runLedger.entryFor(j.runId));
    if (running.length || held.length) return { ok: false, running: running.length, held: held.length, removed: 0 };
    for (const j of mine) this.jobs.delete(j.id);
    this.revision += 1;
    this.schedulePersist();
    return { ok: true, removed: mine.length, running: 0, held: 0 };
  }
}
