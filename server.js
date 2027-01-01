// Static + JSON + SSE server for the worktree monitor, plus Stage-1 agent spawning.
// The HTTP layer never runs git: the scheduler scans in worker threads and the
// store holds the results. Spawned agents go through lib/jobs.js.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
// The push-guard record is a few hundred bytes read at boot and written on an install: sync is the honest shape
// for it, and it is the same file the Settings row reports from.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import { constants as osConstants, cpus, getPriority, homedir, setPriority, tmpdir } from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { logger, log, parseLevel } from "./lib/log.js";
import { syncTiming } from "./lib/sync-timing.js";
import { createHoldFinder } from "./lib/hold-finder.js";
import { createLoopLag, createLoopStackSampler, withActivity, markActivity, currentActivity, realMonotonicMs } from "./lib/loop-lag.js";
import { installExitDiagnostics } from "./lib/exit-diagnostics.js";
import { PerformanceObserver } from "node:perf_hooks";
import { Pool } from "./lib/pool.js";
import { createBootSlice } from "./lib/boot-slice.js";
import { bootTimingOf } from "./lib/boot-timing.js";
import * as remoteStatus from "./lib/remote-status.js";
import { hasLinkedWorktrees } from "./lib/linked-worktrees.js";
import { createSnapshotCache, createSnapshotFile } from "./lib/snapshot-cache.js";
// THE POLLED READS, ONE ANSWER PER KEY (queue row 1287): a second poll inside a short window is answered from the bytes
// the first one wrote, and a poll that arrives while the first is still reading waits for it instead of starting a
// second scan on the same event loop. The table of routes and windows is READ_CACHE_ROUTES, beside the caches below.
import { createReadCache } from "./lib/read-cache.js";
// What a stream PUSH has to say once the reader already has the board: the panes and rows that moved, nothing else
// (lib/snapshot-delta.js). The first frame of a connection is unchanged - board, then the full snapshot.
import { snapshotDelta, snapshotBaseline, snapshotRowPrints, rowFingerprint, createStateSequence } from "./lib/snapshot-delta.js";
// The frame as parts: one blob per project, re-made only for the projects whose row prints moved (queue row 1352).
import { createFrameParts } from "./lib/frame-parts.js";
// Every SSE frame goes out through this: a peer that has stopped reading must not leave frame after frame in the
// heap (lib/sse-write.js). A stuck client is counted and dropped; EventSource reconnects and takes a fresh board.
import { writeClientFrame } from "./lib/sse-write.js";
import { CLIENT_LOG_PATH, createClientLog } from "./lib/client-log.js";
import { createClientLogFile } from "./lib/client-log-file.js";
// Every helper process this panel starts is registered here: it carries a hard ceiling and dies with its
// scope (a job that settled, a scan, the panel on the way out). See lib/child-tree.js for the leak it ends.
import { panelChildren } from "./lib/child-tree.js";
import { treeFactsWorkers } from "./lib/tree-facts-workers.js";
import { portHolder, refusalLine } from "./lib/port-guard.js";
// The handover record (CommonJS, shared with lib/panel-restart.cjs and the supervisor). The boot is its last writer:
// see the settle in the listen callback below.
import panelHandover from "./lib/panel-handover.cjs";
import { worktreeList, prIndex, prFor } from "./lib/project.js";
import { heldBack, failed as hostFailed, answered as hostAnswered, looksLikeHostTrouble } from "./lib/remote-backoff.js";
// THE PER-PROJECT AUTH-HOLD BOOK (lib/auth-hold.js, queue row 1270): a refused SSH key holds its project on a
// doubling cooldown. server.js loads the cached book at boot, so a node restart resumes the holds and their failure
// counts instead of dialling every held project once more.
import { load as loadAuthHolds } from "./lib/auth-hold.js";
import { Store } from "./lib/store.js";
// The events-per-second series the header draws (lib/eps-ring.js, queue row 1227): one counter read a minute into a
// bounded ring, served on /api/state under stats.eps so a rate can be compared with the rate an hour ago.
import { createEpsRing } from "./lib/eps-ring.js";
// The OTHER number the header prints (lib/turn-latency.js, queue row 1286): the provider's own pace, pooled over the
// live runs' completed turn gaps. One rule, here and on every card, and the page only prints what this serves.
import { poolTurnLatency } from "./lib/turn-latency.js";
import { TreeCache, treeListForRead } from "./lib/tree-cache.js";
import { Scheduler, yieldToLoop } from "./lib/scheduler.js";
// The interactive-traffic signal: every /api request except the stream is counted while it is on the loop, and the
// scheduler's heavy-scan gate reads it so background scans stand aside for the page (lib/interactive-traffic.js).
import { countsAsInteractive, interactiveTraffic } from "./lib/interactive-traffic.js";
import { ProjectRegistry, projectsOf } from "./lib/projects.js";
// isLiveJobStatus is main's: the 429 hold asks whether a card's run is live before it re-arms the timer.
// previewRequest is not: this commit moves both previewRequest call sites into lib/features/spawn.js, so
// server.js has no use for the name any more — the import keeps their new name and drops the moved one.
import { Jobs, RELEASE_BRIEF, hermesHome, isLiveJobStatus, makeThreadName } from "./lib/jobs.js";
import { gitIn, scanWorktree, setChildTracker } from "./lib/scan.js";
// The network git reads (`ls-remote`, and the base-ref probe's `git remote`) go through this seam, which hands them to
// the pool's `gitread` job: one `CreateProcess` each, and on this host that is the loop's block (queue row 1590).
import { gitRead } from "./lib/remote-reads.js";
// "Is this directory a tree of its own?" — asked before a reply is started, because a released tree's leftover
// folder answers every `git` call from the project's primary checkout.
import { replyTree } from "./lib/own-tree.js";
// Which tree a run's work is in — cwd first, never a card owner that may be the checkout CONTAINING the tree
// (lib/job-trees.js). Every guard on this side that asks the question reads it here.
import { attachMeaning, filedOwnerPath, isInsidePath, jobTreePath, projectForTree, resolveJobTree, worktreeRootIn } from "./lib/job-trees.js";
import { mergeLabel, mergePrompt } from "./lib/merge-prompt.js";
import { verifyLabel, verifyPrompt } from "./lib/verify-prompt.js";
import { answerDeletes, answerLine, answeredChecks } from "./lib/verify-landed.js";
import { deleteWorktreeRow, discardHalfCutTree } from "./lib/worktree-remove.js";
import { ReleaseRequests, agentCleanupFrom, releaseWorktree, releasesEnabled } from "./lib/worktrees.js";
import { INITIATIVE_TIER_INFO, initiativeTierFrom } from "./lib/initiative-permissions.js";
import { INITIATIVE_ORDER_INFO, initiativeOrderModeFrom } from "./lib/initiative-view-order.js";
import { LINK_SORT_INFO, linkSortModeFrom } from "./lib/link-view-order.js";
import { DELIVER_KINDS, IMAGE_SUFFIXES, Deliverables, rootAdmitting } from "./lib/deliverables.js";
import { ReviewInbox } from "./lib/review-inbox.js";
// The collisions between two live runs (lib/collisions.js): the detector, the record per pair and the reader's ruling.
// lib/collision-flow.js is the sweep that files the pair into the two assistants' queues and hands it to the reader on
// the three conditions; routes/collisions.js is the read, the ask and the ruling.
import { CollisionBook, filingKey, owningTaskFor, taskOpen } from "./lib/collisions.js";
import { filingKeyFor, rulingRowsFor, sweepCollisions } from "./lib/collision-flow.js";
// THE MERGE QUESTION'S ASYNC TWIN (queue rows 1715 and 1731): a merge-tree pair per candidate is up to nine git
// processes, and six of them on the sweep's tick used to run synchronously inside a hold that opened no phase. It lives
// in lib/collision-merge.js beside the synchronous probe it mirrors.
import {
  probeLanded,
  probePairMergeAsync,
  probeSharedFilesAsync,
  probeVersionOnlyAsync,
} from "./lib/collision-merge.js";
import { COLLISIONS_PATH, createCollisionsRoutes } from "./routes/collisions.js";
import { Hosts, docOf, prListing, proposeMapping, renderTemplate } from "./lib/hosts.js";
// What each TREE is waiting on: the reviewer's re-check or the stage's own run, in the durable wait book. A pipeline
// is a TASK's stage sequence now (the PDL bundle, read through lib/pipeline-source.js); a tree carries no rung.
import { TreeWaits, observeGithubPr, observeBitbucketPr } from "./lib/pipelines.js";
import { TreeNames, describeNaming, tagOf, treeKey, autoNameRefusal, namingState, renameRefusal } from "./lib/tree-names.js";
// One slug rule for a tree's name, shared by the cut (lib/jobs.js `makeWorktree`) and the rename here, so a tree
// cut for a task and a tree renamed after it are spelled the same way: whole words, cut between them.
import { treeSlug } from "./lib/tree-slug.js";
import { treeListForSeed } from "./lib/tree-seed-list.js";
import { roundTreeKey } from "./lib/round-tree-names.js";
import { WorktreeNaming } from "./lib/worktree-naming.js";
import { DEFAULT_OWNER, Locks, describeLock, rebaseKey, writerLocks } from "./lib/locks.js";
import { rebaseWorktree } from "./lib/rebase.js";
import { ownCopyOf } from "./lib/sync-state.js";
import { DEFAULT_HIDDEN_COLUMNS, chartColumnsFrom } from "./lib/chart-columns.js";
// The four panel-wide LOOKS (project theme colours, the console's size and weight, the console's row spacing):
// normalised here at load and written by routes/settings.js. lib/looks.js states why they are the server's and what
// the page's one-time adoption is.
import { looksFrom, looksCopy, looksHeld } from "./lib/looks.js";
import { createDescriptions } from "./lib/features/descriptions.js";
import { TodoLists, todoSummary } from "./lib/todos.js";import { auditRepo } from "./lib/hermes-worktrees.js";
import { REFRESH_LINES_SHOWN, RefreshJournal, liveRunIn, mergeDelta, normaliseRefreshAgent, parseCommitFiles, todoProposals } from "./lib/refresh-row.js";
import { ParentBook, isMainName } from "./lib/parents.js";
import { parentLineFor } from "./lib/parent-line.js";
import { cutChildWorktree } from "./lib/child-worktree.js";
import { BRANCH_KINDS, CHILD_KINDS, KIND_LABELS, cutParentChoices, kindChoices, kindFromAnswer, planCut, turnoverChildRefusal } from "./lib/branch-kind.js";
import { Questions, applyPlan, buildPlan, inspectProject, parentWorktreeOf, readPlan, rollGate, rollUp, worktrees as stewardWorktrees, writePlan } from "./lib/steward.js";
import { REASON_REQUIRED, RestartController, providerKeyCheck } from "./lib/restart.js";
import { readPipelineDocument } from "./lib/pipeline-doc.js";
import { Approvals } from "./lib/approvals.js";
// The list the page's dock and GET /api/approvals read: the transport's queue plus the approvals a RUN is parked
// on (lib/approval-feed.js). One list, because both are questions a person can answer right now.
import { approvalFeed } from "./lib/approval-feed.js";
import { PermissionsHistory } from "./lib/permissions-history.js";
// The run's half of the permission history: an approval a RUN is parked on never reaches the CLI transport, so this
// is what writes it to the store the header's popup reads, and what routes the popup's press back to the run
// (lib/run-permissions.js).
import { createRunApprovalBridge, dismissRunApproval, placementLookups, placeOfJob } from "./lib/run-permissions.js";
import { RemoteWrites, POLICIES, DEFAULT_POLICY, policyFrom, policyForProject, policyLabel, allowPushWithoutAskingFor } from "./lib/remote-writes.js";
import {
  PUSH_CHOICES,
  PUSH_CHOICE_LABELS,
  PUSH_REPOS,
  PUSH_REPO_KEYS,
  DEFAULT_PUSH_CHOICE,
  pushChoiceFrom,
  projectPushRow,
  resolvePushPermissions,
  pushModeFor,
  permissionForPush,
  pushPermissionFor,
  treeKindRefusal,
  branchesInPushRefs,
  branchPermission,
  strictestPermission,
  repoKeyForProject,
  legacyDefaults,
} from "./lib/push-permissions.js";
import { installGuard, uninstallGuard, guardState, refreshGuardFiles, normTree } from "./lib/push-guard.js";
// A project's own one-line rules: the config row's shape and the caps live with the module, the file write lives here.
import { projectRulesRow, rulesFrom, validateRules } from "./lib/project-rules.js";
// The rules prefix: the read the chip and the rules bar draw, and the one save that replaces a project's list.
import { RULES_PATH, createProjectRulesRoutes } from "./routes/project-rules.js";
// A project's own GATE: the fast command, the verify list and the full-suite policy its workers are briefed with.
// The record's shape, validation and detection live with the module; the file write lives here; the wire shape is
// its own route.
import { detectGate, gateFrom, projectGateRow, validateGate } from "./lib/project-gate.js";
import { GATE_PATH, createProjectGateRoutes } from "./routes/project-gate.js";
// A project's LANDING POLICY: pr-only opens the PR and parks the row on the reviewer, self-merge opens it and lands
// it. The two modes, the walk (project -> remote repository -> shipped pr-only) and the config row live with the
// module; the file write lives here; the wire shape is its own route beside the gate's.
import { projectLandingRow, resolveLanding, validateLanding } from "./lib/landing-policy.js";
import { LANDING_PATH, createProjectLandingRoutes } from "./routes/project-landing.js";
// The initiatives: the big pieces of work, keyed by tree path in a side store beside the locks (lib/initiatives.js),
// overlaid onto the board's rows on every read, and moved only through the permission box.
import { Initiatives, normTreePath } from "./lib/initiatives.js";
// What a settled run can say about its tree's initiative attachment (queue row 1453): a worker's add is an HTTP call
// this panel answers, so the completion payload has to carry the answer - applied, queued on a dock, or not attempted.
import { runInitiativeFact } from "./lib/run-initiative-fact.js";
// The initiatives' board counts (lib/initiative-stats.js): the tree half the tab's head draws and the row half
// GET /api/stats reports, computed by one function so the two cannot disagree (row 975, R6 and R10).
import { boardCounts, initiativeCounts } from "./lib/initiative-stats.js";
// The board's tag registry (lib/initiative-tags.js): the vocabulary an initiative's `tagIds` resolve against, in its own
// state file beside initiatives.json so a rename of one chip never rewrites a card.
import { InitiativeTags } from "./lib/initiative-tags.js";
// The board-wide links registry (lib/links.js): one record per normalised url, carrying the initiatives it belongs to
// and each initiative's own order. The initiative pane reads its subset from it, so the two surfaces cannot drift.
import { Links, migrateLinksOnBoot } from "./lib/links.js";
import { LINKS_PATH, createLinksRoutes } from "./routes/links.js";
// The per-repo bug list (lib/bugs.js): one file per project under the state directory, written by any agent and
// readable by the page. routes/bugs.js owns the wire shape; the store owns the order, the ids and the refusals.
import { Bugs } from "./lib/bugs.js";
import { BUGS_PATH, createBugRoutes } from "./routes/bugs.js";
import { INITIATIVES_PATH, createInitiativesRoutes } from "./routes/initiatives.js";
// The waves of work: an ordered, gated group of tasks inside one initiative (lib/waves.js), in their own store
// keyed by initiative id. This slice is a READ: the lane in the Initiatives tab, and one GET beside it.
import { Waves } from "./lib/waves.js";
import { createWaveDriver } from "./lib/waves-driver.js";
import { WAVES_PATH, createWavesRoutes, queueRows, waveTemplateLookup } from "./routes/waves.js";
// The reports a task left behind (routes/reports.js): the chip a wave member row draws, the list behind it, and the one
// file it opens in a new tab. A read from the deliverables store joined with a git scan of the task's own tree.
import { REPORTS_PATH, createReportsRoutes } from "./routes/reports.js";
// The pre-written prompts an initiative's assistant rows offer (routes/initiative-prompts.js): one read of
// docs/initiative-prompts.json, with the shape check that keeps a malformed template out of an assistant's composer.
import { PROMPTS_PATH, createInitiativePromptsRoutes } from "./routes/initiative-prompts.js";
// The evidence a wave gate reads (lib/wave-evidence.js): the PR through the host's API, and the landing judged by
// CONTENT on origin/main. The composition root owns the host mapping and the project registry, so the reader is
// built here and handed to both routes that fold waves.
import { artefactPaths, collectWaveEvidence, prByNumber } from "./lib/wave-evidence.js";
// The read's phase clock (lib/read-profile.js); a route opens one only when it is asked with `?profile=1`.
import { countOperation, noteFact } from "./lib/read-profile.js";
// A project's turnover branch: the branch its work rolls up into, named by the reader in the project settings. The
// row shape and validation live with the module; the config write lives here; the wire shape is its own route.
import { baseRefKindLookup, baseRefKindOf, planTurnoverCut, projectTurnoverRow, releasedFields, treeReleasedFields, turnoverBranchForKey, turnoverBranchOf, turnoverBranchesOf, turnoverKeyFrom, turnoverKeyOwner, turnoverListSignature, turnoverLookup, turnoverPolicyOf, validateBaseRefKind, validateTurnoverBranch, validateTurnoverBranches, TURNOVER_POLICIES } from "./lib/project-turnover.js";
import { containerFactsFrom, noTreeSplit, orphanTurnoverEntries, pruneProjectTurnover, readContainerLosses, readTurnoverRefs } from "./lib/turnover-prune.js";
// THE TURNOVER THE BOARD SHOWS IS CHECKED, NOT REMEMBERED (queue row 1217): resolve each named branch (or its recorded
// tip) before presenting it, report a vanished one as absent with its sha and reason, follow a renamed one. The tip book
// is the persisted half git cannot answer for a deleted ref.
import { deleteTurnoverBranch } from "./lib/turnover-branch-delete.js";
import { reflogRename, resolveTurnoverRefs, shortSha, turnoverAbsenceLine, turnoverNoTreeLine, turnoverReleaseLine, turnoverView, withTreeReleaseRecords } from "./lib/turnover-ref.js";
import { releaseStamps as releaseStampsFor, withReleaseStamps } from "./lib/turnover-release.js";
// THE RETIREMENT PLAN (queue row 1465): a pure module that takes the list, the ref answer, the proofs and the clock and
// answers which names have PROVED they landed and may leave the record. Not the absence of a branch, ever.
import { TURNOVER_RETIRE_WINDOW_DAYS, planTurnoverRetirement, turnoverDependants, turnoverRetirementLine, withoutTurnoverBranches } from "./lib/turnover-retire.js";
import { turnoverLandingProofs } from "./lib/turnover-proofs.js";
import { TurnoverTips } from "./lib/turnover-tips.js";
// THE ASK AT THE CUT, END TO END: the one read of a permission record the queue's `permission` hold uses, and the
// resume that cuts the feature's container and restarts the row when the reader allows it (lib/turnover-ask.js).
import { allowTurnoverAsk, permissionStateOf, resumeRowAfterAsk } from "./lib/turnover-ask.js";
import { FRESH_BASE_CHOICES, FRESH_BASE_LABELS, applyFreshBaseChoice } from "./lib/fresh-base.js";
import { BASE_REF_KIND_LABELS, LOCAL_TURNOVER_KIND } from "./lib/base-ref-kind.js";
import { TURNOVER_PATH, createProjectTurnoverRoutes } from "./routes/project-turnover.js";
// The sweep's two doors as one route (routes/sweep-branches.js, queue row 1719): the dry run the project header's press
// draws - every treeless branch with the proof beside it, in the CLI's own lines - and the second press that removes
// pile 1 after re-measuring it. The rule and the apply loop are lib/sweep-landed-branches.js, shared with
// tools/sweep-landed-branches.mjs, so the board and the command cannot disagree about a branch.
import { SWEEP_PATH, createSweepBranchRoutes } from "./routes/sweep-branches.js";
// The sweep's grant (routes/prune-allow.js, queue row 1729): the reader's press mints the document
// tools/worktree-prune.mjs refuses to act without. The mint is lib/prune-allow.js `mintAllow`; this file only hands
// the route the state directory the tool reads and the panel's own token check, exactly as the sweep above does.
import { PRUNE_ALLOW_PATH, createPruneAllowRoutes } from "./routes/prune-allow.js";
// The cleanup chip's one route (routes/project-cleanup.js): POST /api/projects/:id/cleanup, a dry run that returns
// the plan and an apply that runs it. The planner, the measuring and the report are lib/cleanup-*.js; this file only
// hands the route the board's own remover and the events a removed row needs.
import { CLEANUP_PREFIX, createProjectCleanupRoutes } from "./routes/project-cleanup.js";
import { applyCleanup, archiveAndDeleteBranch, orphanSweepLine, readCleanup, sweepOrphanWorktrees, sweepStandingRemovals } from "./lib/cleanup-run.js";
import { autoCleanupLine } from "./lib/auto-cleanup.js";
// The container teardown's on-demand action: the same stop-and-remove the settle runs, for a tree somebody names.
import { CONTAINERS_PATH, createContainerRoutes } from "./routes/containers.js";
import { safeUrl, openerFor, openerForFolder, chromeFor, openFileWith, resolveFileTarget, resolveDefaultBrowser, browserLabel } from "./lib/open-url.js";
import { errorStatus } from "./lib/errors.js";
// The Matrix bridge's process lifecycle (start / stop / liveness / one --self-test). The protocol itself is the
// standalone Python program's; this module only ever owns a child process, its pid file and its log.
import { MatrixBridge, matrixConfig } from "./lib/matrix-bridge.js";
// The Bridge tab's policy: one markdown file in the panel's state folder, served at /api/matrix/policy and
// carried into the bridge turn by the next reader. It is NOT bridge.env and never sits beside the script.
import { MatrixPolicyStore, matrixPolicyTemplate } from "./lib/matrix-policy.js";
// The bridge's OWN reminders, and the assistants' watches as a READ-ONLY projection of them. The list is the
// panel's (`matrix-reminders.json`); the bridge reads it over GET and carries it into the turn, and the POST route
// here can add, complete, re-word and delete a reminder but can never write a watch (lib/matrix-reminders.js
// `apply` refuses those keys before it touches the file).
import { MatrixRemindersStore } from "./lib/matrix-reminders.js";
import { clarifyWindowSeconds, approvalWindowSeconds } from "./lib/hermes-config.js";
import { hermesSessionTail, activityStats, hermesStoreRead } from "./lib/activity.js";
import { createMemoryWatch, HIGH_WATER_BYTES } from "./lib/memory-watch.js";
import { Assistant, ASSISTANT_THREAD, ElementChannel, createBridgeChannel } from "./lib/assistant.js";
// THE QUEUE'S OWN PIECES, for the collision sweep's batched filing (queue row 1681): `addTask` is the pure add the queue
// door applies, `readQueueFile` is the same stat-cached read its view uses, and `writeQueue` (on the assistant) is its
// one writer. The batch composes those three so N filed notices cost one file read and one write instead of N of each.
import { addTask, readQueueFile } from "./lib/assistant/queue.js";
// The page's held reply, made durable: state/held-replies.json. The store owns the record and the claim; server.js
// owns the one acceptance a claim turns into (`startThreadReply`).
import { createHeldReplies } from "./lib/held-replies.js";
// The one attachment convention: the gate that decides which paths a turn may be handed, and the line/block the page
// writes, built here for a turn the PANEL starts (a replayed hold has no page behind it to build them).
import { inheritAttachments, inheritanceBlock } from "./lib/attachments.js";
import { pickDock } from "./lib/assistant/config.js";
// The board's half of the loop-lag sampler: a suspend longer than SLEEP_GAP_WAKE_MS raises the assistant's `sleepgap`
// wake on the one path every other rule uses (`raiseSleepGapWake`). The sampler starts above the assistant, so the
// board is bound to it once the assistant is built below (`bindSleepGapWake`); before that a pause is a log line.
import { bindSleepGapWake, noteHostSleep } from "./lib/assistant/wakes.js";
// THE MACHINE WATCHDOG'S OWN RESULT (queue row 1574). The scheduled task AgentWorktreeGui_PanelWatchdog writes its
// verdict where nothing read it; the sentry's own pass now reads it (lib/assistant.js `tick`), and this binds the
// board that a failure is news to - the same two-line shape the host-sleep rule got in row 1570.
import { bindWatchdogResultWake } from "./lib/watchdog-result.js";
// The two live-tree caps: the compiled defaults, the range the reader may set, and the one reading that says WHAT the
// file held, which number is in force and which file supplied it (`treeCapReading`, served on /api/state beside the
// caps). The same module the cut refuses through, so the boot, the settings route and the refusal cannot disagree.
import { TREE_CAP_PER_ASSISTANT, TREE_CAP_PER_BRANCH, treeCapReading } from "./lib/spawn-check.js";
// THE STORES THAT NAME A TREE FORGET A DEAD ONE (queue row 1236): the one liveness test, and the reader that turns a
// repository's own `for-each-ref` answer into the facts every store's plan is judged on.
import { branchesFromRefs, factsFromRepos } from "./lib/stale-store-scrub.js";
// The per-assistant task queue's prefix, cut into routes/ (step 8 of docs/reports/module-map-2026-11-07.html). One
// import and one row in the mount table: the module owns the routes and the wire shape, the Assistant owns the file
// path and the read-modify-write, and this composition root only hands both of them the transport helpers.
import { QUEUE_PATH, createQueueRoutes } from "./routes/assistant-queue.js";
// THE PATH A BRIEF'S ROW READ IS GUESSED AS (queue row 1735). `/api/queue` has never been a door - the queue is
// mounted once, at QUEUE_PATH - but it is the path a worker reaches for when its brief says "read row N first" and
// names nowhere to read it, and a bare 404 from it was reported as "the panel has no door". The block beside the mount
// loop answers that guess with the door's name; this constant is the one place the guess is spelled.
const QUEUE_GUESS_PATH = "/api/queue";
// The delete control's one write: a dry run that names what would go, and the real press that archives the
// assistant and takes it out of the roster. The module owns the refusals and the archive; this file only mounts it.
import { DELETE_PATH, createDeleteRoutes } from "./routes/assistant-delete.js";
// The digest tail and its READ tool: two GETs over one assistant's transcript and the turn a row's pointer names.
// The module is a reader only - every append is the Assistant's - so mounting it cannot change what a turn says.
import { DIGEST_PATH, READ_PATH, createDigestRoutes } from "./routes/assistant-digest.js";
// The assistant card's gateway profile picker and its Test: the LIVE served set (read when the control is drawn)
// and the two questions one profile answers. A reader plus two GETs; it writes no profile file and shows no key.
import { GATEWAY_PROFILES_PATH, GATEWAY_TEST_PATH, createGatewayRoutes } from "./routes/assistant-gateway.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "./routes/assistant-spawn-check.js";
// The header search's one read: every persisted turn of one assistant, filtered by a query the module (with
// public/core/turn-search.js) interprets - wildcards, a plain substring, and an escaped query that cannot throw.
import { SEARCH_PATH, createSearchRoutes } from "./routes/assistant-search.js";
// The second header search (routes/hot-agent-search.js): the turns the reader wrote to worker agents, across every
// tree. Its prefix shares nothing with the assistant search's, and its module owns what is eligible there.
import { HOT_AGENT_SEARCH_PATH, createHotAgentSearchRoutes } from "./routes/hot-agent-search.js";
// The header's Clarify popup: every question the panel has asked, how each settled, and the reader's re-ask of one
// they missed (routes/clarify-history.js).
import { CLARIFY_PATH, createClarifyHistoryRoutes } from "./routes/clarify-history.js";
// The header's Permissions popup: every permission request the panel has held, the ones still waiting, and how each
// one ended (routes/permissions-history.js). The store is this file's own and the live queue is lib/approvals.js, so
// both travel in; the module owns the page shape, the honest total and the live count.
import { PERMISSIONS_HISTORY_PATH, PERMISSIONS_REASK_PATH, createPermissionsHistoryRoutes } from "./routes/permissions-history.js";
// The state read's prefix, cut into routes/ beside the queue and the delete control: one module for /api/state and
// its /api/audit alias, and one table row each because the alias shares no prefix with the path the board polls.
import { STATE_PATH, AUDIT_PATH, BOARD_PATH, createStateRoutes } from "./routes/state.js";
// The jobs prefix, lifted out of this file's own chain beside the state read: eleven blocks under /api/jobs (the
// read, and the ten writes that settle, steer, answer and file a card) now live in one module, mounted from the
// table. The store, the token, the assistant, the broadcast and the pointers all stay here and travel in.
import { JOBS_PATH, createJobsRoutes } from "./routes/jobs.js";
// The turn handle's one read (routes/turn-read.js, queue row 1621): GET /api/turn/<jobId>:<lid>, the route an assistant
// calls to resolve an `@turn` handle the console's reply arrow wrote into its input. A read-only door: the store is this
// file's, and the module owns the handle's grammar, the caps and every refusal.
import { TURN_READ_PATH, createTurnReadRoutes } from "./routes/turn-read.js";
// The ticket watch's one route: a door onto `assistant.wake` for the cron poller, which lives outside this process.
import { createTicketWatchRoutes } from "./lib/ticket-watch.js";
// The assistant reset: settle an unknown admission through the gateway, then drop this assistant's queued wakes and
// its own watches. Endpoint only — the control that will press it is a separate change. Mounted beside the queue's
// routes because it is the same assistant's control plane, and the module owns the path match, the refusals and the
// wire envelope.
import { createResetRoutes } from "./lib/assistant/reset.js";
// The task pipeline window's read: a queue row's stages, its current one and the gate that ended the one before it.
// Mounted beside the queue's own routes because it is the same record, read one stage deeper.
import { createPipelineWindowRoutes } from "./lib/pipeline-window.js";
// The pipelines a window's assignment control may offer, read from the same bundle. A read, mounted beside the window.
import { createPipelineCatalogueRoutes } from "./lib/task-pipeline-assign.js";
// The pipelines prefix, lifted out of this file's own chain beside the jobs prefix: the PDL catalogue a task is put
// on, read through lib/pipeline-source.js. A tree carries no pipeline, so there is no second list and no save.
import { PIPELINES_PATH, createPipelinesRoutes } from "./routes/pipelines.js";
// The settings prefix, lifted out of this file's own chain beside the other three: the twenty-six answers the
// Settings panel makes, in three runs of the chain, now live in one module mounted from the table. The live config,
// the stores and this file's own setters stay here and travel in; the transport helpers come from
// lib/http/respond.js, as they do for every other row.
import { SETTINGS_PATH, createSettingsRoutes } from "./routes/settings.js";
// The Settings -> General "Storage & cleanup" surface (routes/maintenance.js): the panel's own scratch folder, its
// abandoned atomic-write temp files and its rotated server logs, plus a READ-ONLY process census. The paths come from
// this file's own config (dataDir/stateDir/logsDir/jobsFile) and the keep list from the registry and the checkout.
import { MAINTENANCE_PATH, createMaintenanceRoutes } from "./routes/maintenance.js";
// Importing a studio export into that bundle: an APPEND by pipeline id, refusing a duplicate id by name. The write side
// of the loader, mounted with the two reads because all three answer about the one file.
import { createPipelineBundleImportRoutes } from "./lib/pipeline-bundle-import.js";
import { childTranscript, collectPrompt, subagentsFor, subagentRoster } from "./lib/subagents.js";
import { modelCatalogue, refreshModelCatalogue } from "./lib/hermes-models.js";
import { createSpawn } from "./lib/features/spawn.js";
// The run's wall-clock budget, read the ONE way (queue row 915): a reply continues the thread's own budget, and a
// thread that names none takes the panel's default.
import { budgetSeconds } from "./lib/run-budget.js";
// What a failed gateway probe MEANS: one sentence, keyed on whether there was a status code, a transport
// error, or no answer at all (a timeout). The spawn card and the two run-start routes quote the same text.
import { gatewayRefusalText } from "./lib/gateway-refusal.js";
// The panel's own directories, and every state path derived from them. Nothing below builds one of those
// paths itself any more: `resolveDirs` answers where, `statePaths` answers which file.
import {
  cleanScratch, ensureDirs, humanBytes, measureSize, migrateState, readMigrationJournal,
  resolveConfigPath, resolveDirs, SCRATCH_MARKER, sizeOf, statePaths,
} from "./lib/paths.js";
// HTTP framing lives in lib/http/: respond.js writes the answer and reads the body, transport.js
// decides who may write and attaches the SSE reader, and static.js serves public/. All three are
// handed the state they used to read by closure.
import { authorised, handleStream, pageCaller } from "./lib/http/transport.js";
import { acceptsGzip, gzip, readBody, readRawBody, sendJson, sendJsonText } from "./lib/http/respond.js";
import { serveStatic, PUBLIC_DIR } from "./lib/http/static.js";
import { createBuild } from "./lib/build-version.js";
import { createReleaseNotes } from "./lib/release-notes.js";

// A file an agent produced is meant to be OPENED, and the shell association may hand a .md to a
// browser. Prefer a text editor: Notepad++ when installed, else Windows' notepad (always present),
// else the platform's text opener. Resolved once — the answer cannot change while the panel runs.
let editorResolver = null;
async function editorFor(target) {
  if (!editorResolver) {
    if (process.platform === "win32") {
      let bin = "notepad.exe";
      let base = [];
      for (const candidate of [
        "C:/Program Files/Notepad++/notepad++.exe",
        "C:/Program Files (x86)/Notepad++/notepad++.exe",
      ]) {
        const isFile = await stat(candidate).then((s) => s.isFile()).catch(() => false);
        if (isFile) {
          bin = candidate;
          break;
        }
      }
      editorResolver = (t) => [bin, [...base, t]];
    } else if (process.platform === "darwin") {
      editorResolver = (t) => ["open", ["-t", t]];
    } else {
      editorResolver = (t) => ["xdg-open", [t]];
    }
  }
  return editorResolver(target);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The vendored mermaid, read once (and gzipped lazily once, with an ETag): the flow dialog's Preview is the only
// reader, and a 2.5 MB file per open would be a disk read and gzip for bytes that cannot change while the process runs.
let MERMAID_ASSET = null;
// The panel's git/gh helpers. Same call shape as `promisify(execFile)`, but tracked: the child is in the
// registry, its timeout is a CEILING for its kind, and the deadline kills the tree rather than the one pid
// — which is what stops a push's pre-push hook (a changelog check taking minutes) outliving the push.
const execP = (bin, args, opts = {}) => panelChildren.exec("panel", bin, args, opts);
// The panel's version is declared once, in package.json: read it here so the page can say which
// build is running without a second copy to keep in step.
const PACKAGE_JSON_PATH = path.join(HERE, "package.json");
const VERSION = await readFile(PACKAGE_JSON_PATH, "utf8")
  .then((t) => JSON.parse(t).version || null)
  .catch(() => null);
// The version the CHECKOUT carries NOW, cached by (mtimeMs, size) so /api/build polls avoid readFileSync + JSON.parse
// when package.json is unchanged, while still detecting an on-disk bump before a restart (`restart-controller.js`
// compares this against boot `VERSION` to refuse only no-op restarts).
let packageVersionCache = { mtimeMs: -1, size: -1, version: VERSION };
const packageVersion = () => {
  try {
    const info = statSync(PACKAGE_JSON_PATH);
    if (info.mtimeMs === packageVersionCache.mtimeMs && info.size === packageVersionCache.size) {
      return packageVersionCache.version;
    }
    const version = JSON.parse(readFileSync(PACKAGE_JSON_PATH, "utf8")).version || null;
    packageVersionCache = { mtimeMs: info.mtimeMs, size: info.size, version };
    return version;
  } catch {
    return null;
  }
};

// ---- the checkout's own changelog -------------------------------------------------------------
// Settings → Updates answers "what changed since the build I am running?" from CHANGELOG.md at the panel
// root — the file `npm run changelog` renders from the tags. The file is ~230 KB and the tab draws ten
// releases, so the read stops at the (limit + 1)th release heading: everything below it is history the
// answer would throw away, and a panel that restarted should not parse 251 releases to draw ten.
const CHANGELOG_FILE = "CHANGELOG.md";
const CHANGELOG_DEFAULT = 10;
const CHANGELOG_MAX = 50;
// The one shape `tools/changelog.mjs` writes, and the only one this parses. A file of prose carries no
// heading and is answered as EMPTY, never as a blank box: the two states mean different things to a reader.
const CHANGELOG_HEADING = /^##\s+v(\d+\.\d+\.\d+)\s+—\s+(\d{4}-\d{2}-\d{2})\s+·\s+(\d+)\s+commits?\s*$/;
const CHANGELOG_CHUNK = 64 * 1024;

// A limit the tab asked for: absent is the default, an unreadable one is the default too (never 0, which
// would draw an empty box and read exactly like a file with nothing in it), and past the cap is the cap.
function changelogLimitFrom(value) {
  const raw = value == null ? "" : String(value).trim();
  if (!raw) return CHANGELOG_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return CHANGELOG_DEFAULT;
  return Math.min(CHANGELOG_MAX, Math.max(1, Math.trunc(n)));
}

// Read only the head of the file, in 64 KiB reads. The count is taken over what has arrived so far, so a
// heading split across a chunk boundary is counted one read later — the stop is never EARLIER than the
// (limit + 1)th heading, which is the only direction that matters here.
async function readChangelogHead(file, limit, size) {
  const handle = await open(file, "r");
  try {
    const decoder = new StringDecoder("utf8");
    const buf = Buffer.alloc(CHANGELOG_CHUNK);
    let text = "";
    let read = 0;
    while (read < size) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(buf.length, size - read), read);
      if (!bytesRead) break;
      read += bytesRead;
      text += decoder.write(buf.subarray(0, bytesRead));
      if ((text.match(/^##\s+v/gm) || []).length > limit) break;
    }
    return text + decoder.end();
  } finally {
    await handle.close();
  }
}

// One release's body as the tab draws it: the group headings and the bullets, with the commit link's
// markdown reduced to the short sha a reader can say out loud. The sha/compare line immediately under the
// heading is metadata for GitHub's web view, not something the panel repeats.
function changelogBodyLines(body) {
  const out = [];
  for (const raw of body) {
    const line = raw.trim();
    if (!line || line.startsWith("[`")) continue;
    if (line.startsWith("### ")) {
      out.push(`### ${line.slice(4).trim()}`);
      continue;
    }
    if (!/^[-*]\s+/.test(line)) continue;
    out.push(`- ${line.replace(/^[-*]\s+/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`/g, "")}`);
  }
  return out;
}

// Newest-first, because the file is written that way and a reader wants the top: the first heading is the
// release the panel serves, the ones below it are what it replaced.
function parseChangelogSections(text, limit) {
  const sections = [];
  let current = null;
  for (const line of text.split("\n")) {
    const heading = CHANGELOG_HEADING.exec(line);
    if (heading) {
      if (current) sections.push(current);
      if (sections.length >= limit) {
        current = null;
        break;
      }
      current = { version: heading[1], date: heading[2], commits: Number(heading[3]), lines: [] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) sections.push(current);
  return sections.slice(0, limit).map((section) => ({ ...section, lines: changelogBodyLines(section.lines) }));
}
// PANEL_CONFIG lets a second instance run from the same code with its own config and port —
// a sandbox or a demo you can click around in without touching the real one:
//   set PANEL_CONFIG=C:\path\to\panel-config.json && node server.js
//
// Otherwise the file has two homes, and lib/paths.js decides between them: `<dataDir>/config.json` when an
// install has been moved there, else `config.json` beside this checkout — so an existing install keeps
// running untouched, and moving the file is what opts into the new home.
const CONFIG_FILE = resolveConfigPath({ here: HERE });
const CONFIG_PATH = CONFIG_FILE.path;
// The folder the config was read from. It is a PROTECTED path (the clean route must never empty it) and the place a
// second instance keeps its own files, never a place to derive a state file from: that is lib/paths.js's job, and a
// guard in test/paths.test.js fails on any other `path.dirname(CONFIG_PATH)`.
const CONFIG_DIR = path.dirname(CONFIG_PATH);

// The level has to be in force BEFORE the boot prints its own first lines, so the config is peeked
// synchronously here — WAG_LOG_LEVEL (environment) beats config.json `logging.level`, and loadConfig
// re-applies the fully normalised value later. Levels and line shapes: lib/log.js.
function bootLogLevel() {
  const fromEnv = String(process.env.WAG_LOG_LEVEL || "").trim();
  if (fromEnv) return parseLevel(fromEnv);
  try {
    return parseLevel(JSON.parse(readFileSync(CONFIG_PATH, "utf8"))?.logging?.level);
  } catch {
    return "info";
  }
}
logger.setLevel(bootLogLevel());
// The child supervisor writes through the panel's own log, so a killed helper is one line beside every other
// boot/shutdown line rather than a second stream.
panelChildren.setLog((line) => log(line));
// scan.js runs in worker threads AND here (the board's own reads call scanWorktree directly). The workers set
// their own per-scan tracker; this thread's reads belong to the panel's list, so a shutdown kills them.
setChildTracker(panelChildren, "panel");

// The versioned static bundle: one hash over everything the shell loads, computed here at boot and
// re-read when a file under public/ moves. The shell's asset URLs carry it and GET /api/build
// answers with it — that is how a tab open since yesterday learns the panel changed.
//
// THE ONE QUESTION IT ASKS THE LOOP (queue row 1758): a scan whose 1200 ms deadline was missed while the panel's loop
// was held is not a slow scan, so the deadline reads the sampler's last ten seconds before it blames the scan and gives
// it one bounded wait instead of serving the stale bundle. `loopLag` is declared further down this module (a sampler
// needs the class the process runs at), so this is a getter rather than a value, and a boot that reaches it before the
// sampler exists answers 0 and keeps the old behaviour.
const build = createBuild({
  publicDir: PUBLIC_DIR,
  semver: VERSION,
  log,
  loopHeldMs: () => {
    try {
      return loopLag.stats().maxMs10s;
    } catch {
      return 0;
    }
  },
});
const buildAtBoot = await build.current();

// The update chip's expanded panel as data: one line per release between the build a tab is running
// and the build on disk. The parse is held against CHANGELOG.md's mtime and size (lib/release-notes.js),
// so the page's 30 second poll stats one file and slices a range instead of reading 230 KB of changelog.
const releaseNotes = createReleaseNotes({ file: path.join(HERE, CHANGELOG_FILE), log });

// The folder a panel with no named scan roots looks at: its own parent, so a bare clone is immediately useful and an
// emptied list still shows a board instead of nothing. Settings → Board writes `scanRoots`; this is what an empty
// list means, and the tab says so rather than leaving a blank board unexplained.
const DEFAULT_SCAN_ROOT = path.dirname(HERE);

// The one normalisation every root goes through — config.json, the write route and discovery all have to agree on
// what "the same folder" is, or a list saved with a trailing slash and checked without one is two roots. Repeated
// slashes are collapsed too (a typed path can carry `//`), EXCEPT a leading `//`, which is a UNC share and not a typo.
const normRoot = (p) =>
  String(p || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, (m, at) => (at === 0 ? "//" : "/"))
    .replace(/\/+$/, "");

// Which roots the board actually walks, and which the file names. `scanRoots` is the EFFECTIVE list every reader in
// this file already uses (discovery, the clone and new-project routes, the boot sweep), so nothing downstream has to
// learn about the fallback; `scanRootsConfigured` is what config.json says (possibly empty) and `scanRootsFallback`
// is the fact the settings tab needs in order to explain an empty list. Declared above loadConfig's CALL, which is
// the only order that matters: the function body reads them when it runs, not when it is defined.
function applyScanRoots(cfg, roots) {
  const configured = (Array.isArray(roots) ? roots : []).map(normRoot).filter(Boolean);
  cfg.scanRootsConfigured = configured;
  cfg.scanRootsFallback = configured.length === 0;
  cfg.scanRoots = configured.length ? configured : [DEFAULT_SCAN_ROOT];
  return cfg;
}

// How many of a project's worktrees its chart draws on first paint. The top-N projection itself is the client's
// (public/app.js `chartTopOrder`: last activity newest first, then by name), because that is where the rows and their
// activity live; this is only the number, kept in the panel's own config.json so it survives a restart and applies
// to every browser. 0 draws every tree.
//
// A value that cannot be read as a number or a count falls back to the DEFAULT rather than to 0: an unreadable
// number must never silently switch a limit off (and Number(null) is 0, so "absent" is handled first).
const CHART_TOP_DEFAULT = 10;
const CHART_TOP_MAX = 5000;
function chartTopCountFrom(value) {
  if (value == null || value === "") return CHART_TOP_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return CHART_TOP_DEFAULT;
  return Math.min(CHART_TOP_MAX, Math.round(n));
}

// THE TASK CARD'S PRICE LIMIT (queue row 1322). It is a SETTING now, not a constant: the total on a queue card is
// coloured against this number, and a warning that fires at a figure the reader cannot move is a warning they cannot
// calibrate - ten dollars is right for a quick row and wrong for a landing, so the colour stopped meaning anything on
// exactly the expensive cards it was built for. This module OWNS the number and its stated default; the chip reads it
// from the settings payload where its colour is decided (public/board/queue-row.js) and keeps no copy of it.
//
// ZERO OR EMPTY MEANS NO LIMIT, and that is a real answer rather than a missing one: the card still draws its total, in
// the neutral colour, and its hover says nothing is limited - never the red of a breach and never the green of a safe
// one. The key being ABSENT is the default, which is what keeps a panel that has never touched this row behaving
// exactly as it did before the row existed. A value that is present but unreadable (and not empty) falls back to the
// DEFAULT rather than to 0, for the same reason the age threshold does: a typo must never silently remove the warning.
const TASK_PRICE_LIMIT_USD_DEFAULT = 10;
const TASK_PRICE_LIMIT_USD_MAX = 100000;
function taskPriceLimitUsdFrom(value) {
  if (value === undefined) return TASK_PRICE_LIMIT_USD_DEFAULT;
  if (value === null || value === "") return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return TASK_PRICE_LIMIT_USD_DEFAULT;
  return Math.min(TASK_PRICE_LIMIT_USD_MAX, Math.round(n * 100) / 100);
}

// THE REASONING ROWS' OWN SIDE MARGIN (queue row 1308). Until this key existed the inset of a thinking row WAS the
// console text side margin (--con-side, 10px) and nothing else, so a reader could not set the reasoning apart from the
// output under it: moving the console's text moved every line with it. This module OWNS the number and its stated
// default; the page writes it as one CSS variable (public/settings.js) and the stylesheet reads that variable with
// today's console margin as the fallback (public/console.css).
//
// THE DEFAULT IS 10, which is the console text side margin the row has always taken, so a panel that never touches this
// row draws exactly what it drew before the row existed. For that same default the page writes NO variable at all, so
// the row keeps following Console text side margin - a reader who widened that margin keeps their thoughts in step with
// their text.
//
// THE FLOOR IS THAT SAME 10 (queue row 1461). Row 1308 shipped a range from 0, and the stylesheet spends the number as
// a DIFFERENCE against the console's own margin: every stored value under the console's text margin therefore computed
// a NEGATIVE margin, which slid the reasoning out over the console's left padding - the state the reader photographed.
// The number is an INSET FROM THE CONSOLE'S BOX EDGE, and a row inscribed inside that box cannot be inset by less than
// the box's own padding, so 10 is the smallest number that means anything: at it (and at anything the console's own
// margin already exceeds) the row sits ON the console's text column, which is where it has always been drawn. A file
// that still carries 0..9 is MIGRATED UP to 10 at boot rather than reinterpreted silently - see loadConfig, which names
// the value it raised and rewrites the file. A value that is present but unreadable falls back to the DEFAULT rather
// than to the floor, for the same reason the price limit does: a typo must never flatten the reasoning into the frame.
const CON_THOUGHT_SIDE_DEFAULT = 10;
const CON_THOUGHT_SIDE_MIN = 10;
const CON_THOUGHT_SIDE_MAX = 60;
function conThoughtSideFrom(value) {
  if (value === undefined || value === null || value === "") return CON_THOUGHT_SIDE_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n)) return CON_THOUGHT_SIDE_DEFAULT;
  return Math.min(CON_THOUGHT_SIDE_MAX, Math.max(CON_THOUGHT_SIDE_MIN, Math.round(n)));
}

// THE REASONING BLOCK'S WIDTH (queue row 1475), in characters: the measure the block's reading column is capped at.
// It used to be a hard-coded 68ch in public/console.css, so no setting could widen the block the reader was looking
// at; the sheet now reads --con-thought-measure with 68ch as its fallback and this is the key behind it. 68 is the
// DEFAULT and it is exactly what the sheet drew before the row existed, so an absent key changes nobody's view.
// A hand-edited file outside 40..140, or one that is not a number at all, is pulled into the range at boot (or back
// to the default when it is unreadable) rather than drawn as typed - the same forgiving half the price limit and the
// side margin get, and loadConfig names what it changed.
const CON_THOUGHT_MEASURE_DEFAULT = 68;
const CON_THOUGHT_MEASURE_MIN = 40;
const CON_THOUGHT_MEASURE_MAX = 140;
function conThoughtMeasureFrom(value) {
  if (value === undefined || value === null || value === "") return CON_THOUGHT_MEASURE_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n)) return CON_THOUGHT_MEASURE_DEFAULT;
  return Math.min(CON_THOUGHT_MEASURE_MAX, Math.max(CON_THOUGHT_MEASURE_MIN, Math.round(n)));
}

// How long a parent the reader collapsed stays a decision about everything under it before the page writes every
// card inside into its remembered fold set (Settings → Board → Collapse cascade). 0 disables the cascade. An
// unreadable value falls back to the DEFAULT rather than to 0, for the same reason the age threshold does: a typo
// must never silently switch a behaviour off (and Number(null) is 0, so "absent" is handled first).
const COLLAPSE_AFTER_DEFAULT = 30;
const COLLAPSE_AFTER_MAX = 3600;
function collapseAfterSecondsFrom(value) {
  if (value == null || value === "") return COLLAPSE_AFTER_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return COLLAPSE_AFTER_DEFAULT;
  return Math.min(COLLAPSE_AFTER_MAX, Math.round(n));
}

// Logging: which lines are printed (five levels, see lib/log.js) and the two thresholds that turn
// "the page stopped answering" into a log line — `stallWarnMs` for one event-loop stall and
// `slowRequestMs` for one request. An unreadable value falls back to the default, never to 0:
// a typo must not switch the instrument off.
const LOG_DEFAULTS = { level: "info", stallWarnMs: 1000, slowRequestMs: 1000 };
function loggingSettingsFrom(value) {
  const v = value && typeof value === "object" ? value : {};
  const num = (x, d) => {
    const n = Number(x);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    level: parseLevel(v.level, LOG_DEFAULTS.level),
    stallWarnMs: num(v.stallWarnMs, LOG_DEFAULTS.stallWarnMs),
    slowRequestMs: num(v.slowRequestMs, LOG_DEFAULTS.slowRequestMs),
  };
}

// ---- THE PANEL'S OWN PROCESS PRIORITY (queue row 1293) ---------------------------------------------
// WHY THIS EXISTS. The panel inherits whatever scheduler class its parent hands it, and under the board's own
// launcher that class has been BelowNormal: the supervisor, the launcher it starts from and the panel all report
// os.getPriority() === 10. On a host whose other processes hold most of the cores, the scheduler PARKS a
// BelowNormal process while they run, and the holds land in this log as
// `event loop stalled Nms (descheduled, cpu 3%, ...)`: time the OS took away, not time the code spent. Row 1289
// measured the contest - ten processes the panel does not control holding 9.1 of 16 cores with a run queue of 61,
// and the panel the only BelowNormal process in it - and its first recommendation is this one.
//
// WHAT THIS DOES. Claims NORMAL once, on the way up, and records the number the OS reports BEFORE and AFTER the
// claim, so the claim is a measurement and not an assumption. NORMAL and nothing above it: the finding is a panel
// losing a fair fight, not a panel that ought to win an unfair one, and a higher class on a host at run queue 61
// would take cores from the workers that make the load in the first place.
//
// THE KNOB. config.json `processPriority` names the level, exactly like the other boot behaviour in this file
// (`logging.level`, `autoCleanup`, `scanQueueMax`, `treeCapPerAssistant`):
//
//   "normal"         (the default) claim NORMAL at boot. This is what the row asks for and what a panel that has
//                    never heard of the key gets.
//   "below-normal"   claim BELOW_NORMAL instead, the class the panel used to inherit, for a reader who wants the
//                    old behaviour back without the old build.
//   "keep"           make no call at all: the inherited class stands, and the boot still logs what it is. This is
//                    the off switch, and it is the value to use on a host where the parent already sets the class.
//
// A value this build does not know falls back to "normal" and says so on one warn line, the way an out-of-range
// `treeCapPerAssistant` does: a typo must never leave the panel at a class nobody asked for in silence.
//
// A REFUSED CLAIM IS A WARNING, NEVER A CRASH. A host that will not let this process raise its own class (a policy,
// a container, a platform whose os.setPriority is absent) gets one warn line naming the error and the class the
// process actually runs at, and the boot carries on: a panel at the wrong class is slow, a panel that will not boot
// is a board nobody can use. The record is served on /api/build (`priority`) and /api/diagnostics (`priority`), so
// the running panel answers "what class am I at" without anyone reading a log or trusting this comment.
const PROCESS_PRIORITY_DEFAULT = "normal";
// The levels this build will claim. Deliberately short: nothing above NORMAL, for the reason in the block above.
const PROCESS_PRIORITY_CHOICES = ["normal", "below-normal", "keep"];
const PROCESS_PRIORITY_LEVELS = { normal: "PRIORITY_NORMAL", "below-normal": "PRIORITY_BELOW_NORMAL" };

function processPriorityChoice(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return { setting: PROCESS_PRIORITY_DEFAULT, note: null };
  if (PROCESS_PRIORITY_CHOICES.includes(raw)) return { setting: raw, note: null };
  return {
    setting: PROCESS_PRIORITY_DEFAULT,
    note: `processPriority "${String(value).trim()}" is not a level this build knows (${PROCESS_PRIORITY_CHOICES.map((c) => `"${c}"`).join(", ")}) - claiming "${PROCESS_PRIORITY_DEFAULT}" instead`,
  };
}

// The number os.setPriority takes for a setting, or null when there is nothing to claim ("keep") or this runtime
// does not publish the level. os.constants.priority is read through a guard because a platform without it is a
// refusal to report, not a boot failure.
function processPriorityTarget(setting) {
  const name = PROCESS_PRIORITY_LEVELS[setting];
  const value = name && osConstants && osConstants.priority ? osConstants.priority[name] : null;
  return Number.isFinite(value) ? value : null;
}

/**
 * Claim the class `processPriority` names, once, on the way up. Never throws: a refused claim is a warn line and the
 * record says what the OS answered instead. Returns the record /api/build and /api/diagnostics serve (with a live
 * read added by processPriorityReport below).
 */
function claimProcessPriority(setting) {
  const held = {
    setting,
    file: CONFIG_PATH,
    before: null,
    after: null,
    claimed: false,
    refused: null,
    at: new Date().toISOString(),
  };
  try {
    held.before = getPriority();
  } catch {
    held.before = null;
  }
  if (setting === "keep") {
    held.after = held.before;
    log(`process priority: kept as inherited (os reports ${held.before}, setting "${setting}") - config.json processPriority makes no call`);
    return held;
  }
  const target = processPriorityTarget(setting);
  if (target === null) {
    held.refused = `this runtime publishes no priority level for "${setting}"`;
    logger.warn(`process priority: ${held.refused} - staying at ${held.before}, boot continues`);
    return held;
  }
  try {
    setPriority(target);
    held.after = getPriority();
    held.claimed = held.after === target;
    log(`process priority: claimed ${setting} (os reports ${held.after}, was ${held.before}) - config.json processPriority, ${CONFIG_PATH}`);
  } catch (e) {
    held.refused = String((e && e.message) || e);
    try {
      held.after = getPriority();
    } catch {
      held.after = held.before;
    }
    logger.warn(`process priority: the OS refused ${setting} (${held.refused}) - staying at ${held.after}, boot continues`);
  }
  return held;
}

// The record plus a LIVE read, so a caller answering "what class is this process at" is answered by the OS now
// rather than by the boot's memory of it.
function processPriorityReport() {
  let now = null;
  try {
    now = getPriority();
  } catch {
    now = null;
  }
  return { ...processPriority, now };
}

async function loadConfig() {
  // A fresh clone may have no config.json yet: start on defaults and say so, rather than dying.
  let cfg;
  // WHY the file did not answer, when it did not. The two live-tree caps are read from it, and a stored 6 that is not
  // in force because the file moved or cannot be parsed is the defect queue row 1230 names: the reader is told which
  // file did not answer and which compiled number stands in its place, instead of discovering it from a refusal.
  let configReadError = null;
  try {
    cfg = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch (e) {
    configReadError = String((e && e.message) || e);
    log(`no readable config.json (${configReadError}) - using defaults`);
    // Default to the folder the panel itself sits in, so a bare clone is immediately useful. Written as an empty
    // list so the fallback is one code path: an unreadable file and an emptied list mean the same board.
    cfg = {};
  }
  applyScanRoots(cfg, cfg.scanRoots);
  cfg.port = Number(cfg.port) || 7331;
  // Loopback by default. This panel can now spawn agents, so binding it to the LAN
  // would be unauthenticated remote code execution.
  cfg.host = cfg.host || "127.0.0.1";
  // The token that gates writes from other machines comes from the ENVIRONMENT, never from this file.
  // config.json is the reader's own file, but a secret written into a settings file sits in plain text in every
  // copy of it (a backup, a pasted config) — PANEL_TOKEN is the one place the token lives.
  // PANEL_TOKEN is read once, at boot; if it is missing or empty there is simply no token, and authorised()
  // then REFUSES every non-loopback write rather than letting one through — the door closes when the variable
  // is absent, it does not open. A leftover "token" key in the file is ignored, loudly, so an old secret cannot
  // look like it is doing something.
  const fileToken = typeof cfg.token === "string" ? cfg.token.trim() : "";
  const envToken = String(process.env.PANEL_TOKEN || "").trim();
  cfg.token = envToken || null;
  if (fileToken) {
    log(envToken
      ? 'config.json still has a "token" key — ignoring it: PANEL_TOKEN from the environment wins, so remove the key from the file'
      : 'config.json has a "token" key but no PANEL_TOKEN in the environment — the file\'s token is IGNORED; set PANEL_TOKEN or writes from other machines stay refused');
  }
  cfg.refreshSeconds = Number(cfg.refreshSeconds ?? 30);
  cfg.worktreeSeconds = Number(cfg.worktreeSeconds ?? 5);
  cfg.midSeconds = Number(cfg.midSeconds ?? 30);
  cfg.dormantSeconds = Number(cfg.dormantSeconds ?? 60);
  cfg.slowSeconds = Number(cfg.slowSeconds ?? 60);
  // How long a parent the reader collapsed stays a decision about everything under it: the page holds one timer per
  // collapsed parent, and when it fires every card under that parent is written into the browser's remembered fold
  // set. Server-side like the age threshold below, so it survives a restart and applies to every browser.
  cfg.collapseAfterSeconds = collapseAfterSecondsFrom(cfg.collapseAfterSeconds);
  cfg.logging = loggingSettingsFrom(cfg.logging);
  // THE CLASS THE PANEL RUNS AT (queue row 1293). Normalised here with every other boot setting, so the claim below
  // reads one value and the Settings surface, the boot log and /api/build cannot disagree about it. The note a typo
  // produces is kept on the config so the boot can print it once, by name, instead of silently claiming something
  // the reader did not ask for.
  const processPriorityPick = processPriorityChoice(cfg.processPriority);
  cfg.processPriority = processPriorityPick.setting;
  cfg.processPriorityNote = processPriorityPick.note;
  // HOW THE ASSISTANT'S PANE IS DRAWN: one `docked` rail or one `floating` window for the WHOLE panel, out of this
  // file because it is the panel's own frame and not any assistant's. ABSENT is not `docked` here: it means the
  // panel has never made this choice, which is what lets a per-assistant value written by the older build be
  // adopted (by the page, which knows which assistant is on screen) instead of dropped. A key that IS present but
  // says something this build has no frame for reads as the default, so a hand edit cannot strand the pane.
  cfg.dockMode = Object.prototype.hasOwnProperty.call(cfg, "dockMode") ? pickDock(cfg.dockMode) : null;
  cfg.fetchSeconds = Number(cfg.fetchSeconds ?? 600);
  // THE AUTOMATIC CLEANUP PASS. OFF unless the file says the literal true: a panel that never opted in must not
  // remove a worktree on its own, and an absent key is the default, not a missing setting. `autoCleanupSeconds` is
  // the once-a-day clock (one minute minimum, so a test can drive it on seconds rather than a waiting day).
  cfg.autoCleanup = cfg.autoCleanup === true;
  cfg.autoCleanupSeconds = Math.max(60, Number(cfg.autoCleanupSeconds ?? 86400) || 86400);
  cfg.threads = Number(cfg.threads) || Math.max(1, Math.min(4, cpus().length - 1));
  // The bounded, per-project-coalesced, visibility-prioritised pending scan queue (lib/scan-queue.js): a cap on
  // the whole queue, a cap per project, the age at which a hidden scan is promoted for fairness, and how many
  // visible scans run before a hidden one is forced through. All optional so an existing config.json keeps its
  // behaviour with these defaults.
  cfg.scanQueueMax = Math.max(1, Math.floor(Number(cfg.scanQueueMax) || 64));
  cfg.scanQueuePerProject = Math.max(1, Math.floor(Number(cfg.scanQueuePerProject) || 4));
  cfg.scanStarvationMs = Math.max(1, Number(cfg.scanStarvationMs) || 30000);
  cfg.scanFairnessWindow = Math.max(1, Math.floor(Number(cfg.scanFairnessWindow) || 3));
  cfg.scanDeferRetryMs = Math.max(1, Number(cfg.scanDeferRetryMs) || 5000);
  // How many of a project's worktrees its chart draws before the reader opens the rest. Server-side, like scanMode
  // below: it lives in this file so it survives a restart and applies to every browser. The retired
  // `hideOlderThanDays` is NOT read: a file that still carries it keeps to the default (or its own chartTopCount),
  // never to "0", and the settings sentence names the ignored key so the reader can delete it.
  cfg.chartTopCount = chartTopCountFrom(cfg.chartTopCount);
  // The task card's price limit, in dollars (Settings > Cards). An absent key keeps today's ten; 0 or empty means NO
  // limit at all, which the card draws neutral. The same normaliser the save route uses, so the number in force after a
  // restart is the number the route stored.
  cfg.taskPriceLimitUsd = taskPriceLimitUsdFrom(cfg.taskPriceLimitUsd);
  // The reasoning rows' own side margin, in px (Settings > Display). An absent key keeps today's ten, which is the
  // console text side margin the thoughts have always taken. The same normaliser the save route uses, so the number in
  // force after a restart is the number the route stored.
  //
  // A STORED NUMBER BELOW THE FLOOR IS MIGRATED, NOT REINTERPRETED (queue row 1461). Row 1308 shipped 0..60, and every
  // value under the console's text margin drew a negative margin in the stylesheet; the floor is ten now. A file that
  // still carries 0..9 is raised in the number in force, in the Settings box and in the file itself - and this boot line
  // names the value it read, so the change is said out loud rather than discovered from a row that looks different.
  const storedThoughtSide = cfg.conThoughtSide;
  cfg.conThoughtSide = conThoughtSideFrom(storedThoughtSide);
  if (storedThoughtSide !== undefined && storedThoughtSide !== null && storedThoughtSide !== "" && Number(storedThoughtSide) !== cfg.conThoughtSide) {
    log(
      `thought side margin: config.json's ${JSON.stringify(storedThoughtSide)} is outside ${CON_THOUGHT_SIDE_MIN}..${CON_THOUGHT_SIDE_MAX} - ` +
        `${cfg.conThoughtSide}px is in force (the reasoning rows sit on the console's text column at the floor) and the file is being migrated to it`,
    );
    try {
      await patchPanelConfig({ conThoughtSide: cfg.conThoughtSide });
    } catch (e) {
      log(`thought side margin: could not rewrite config.json (${String((e && e.message) || e)}) - ${cfg.conThoughtSide}px stays in force and the file still carries the old number`);
    }
  }
  // THE REASONING BLOCK'S WIDTH (queue row 1475). The default is 68ch - the number the stylesheet hard-coded - so an
  // absent key changes nothing. A hand-edited number outside 40..140 is pulled into the range in the number in force,
  // in the Settings box and in the file, and this boot line names what it read: the same rule the side margin above
  // follows, because a value the route would refuse must not be drawn silently instead.
  const storedThoughtMeasure = cfg.conThoughtMeasure;
  cfg.conThoughtMeasure = conThoughtMeasureFrom(storedThoughtMeasure);
  if (storedThoughtMeasure !== undefined && storedThoughtMeasure !== null && storedThoughtMeasure !== "" && Number(storedThoughtMeasure) !== cfg.conThoughtMeasure) {
    log(
      `thought width: config.json's ${JSON.stringify(storedThoughtMeasure)} is outside ${CON_THOUGHT_MEASURE_MIN}..${CON_THOUGHT_MEASURE_MAX} - ` +
        `${cfg.conThoughtMeasure}ch is in force and the file is being migrated to it`,
    );
    try {
      await patchPanelConfig({ conThoughtMeasure: cfg.conThoughtMeasure });
    } catch (e) {
      log(`thought width: could not rewrite config.json (${String((e && e.message) || e)}) - ${cfg.conThoughtMeasure}ch stays in force and the file still carries the old number`);
    }
  }
  // THE TWO LIVE-TREE CAPS (Settings > Board). The compiled numbers are the defaults; a stored value in config.json is
  // the reader's own. A hand-edited value that is not a whole number in range falls back to the default rather than to
  // 0, for the same reason the age threshold does: a typo must never stop every cut, and it must never remove the cap.
  // The settings route refuses a bad value by name before it is stored, so this path is for a file edited by hand.
  //
  // AND THE FALLBACK IS NEVER SILENT (queue row 1230). `treeCapReading` names the file this boot read, the value it
  // rejected and the number that is in force, and that record rides /api/state beside the caps - so a panel serving 4
  // because config.json says "six", or because the file it expected is not there, says so rather than quietly moving
  // the reader's 6. It also names WHICH file supplied the number (`source`: PANEL_CONFIG, dataDir or checkout), which
  // is the fact a reader needs when a cap they did not touch is not the one they set.
  const capReadings = {
    perAssistant: treeCapReading({
      key: "treeCapPerAssistant",
      value: cfg.treeCapPerAssistant,
      fallback: TREE_CAP_PER_ASSISTANT,
      file: CONFIG_PATH,
      source: CONFIG_FILE.source,
      present: configReadError === null,
      readError: configReadError,
    }),
    perBranch: treeCapReading({
      key: "treeCapPerBranch",
      value: cfg.treeCapPerBranch,
      fallback: TREE_CAP_PER_BRANCH,
      file: CONFIG_PATH,
      source: CONFIG_FILE.source,
      present: configReadError === null,
      readError: configReadError,
    }),
  };
  cfg.treeCapPerAssistant = capReadings.perAssistant.inForce;
  cfg.treeCapPerBranch = capReadings.perBranch.inForce;
  cfg.treeCapSources = capReadings;
  // The sentences /api/state carries and the Settings row paints. Empty on the normal case (both keys accepted), so a
  // reader who never touched the file is not handed a warning about a setting that is behaving.
  cfg.settingsWarnings = [capReadings.perAssistant.warning, capReadings.perBranch.warning].filter(Boolean);
  for (const said of cfg.settingsWarnings) log(`live-tree cap: ${said}`);
  cfg.hideOlderDaysIgnored = Object.prototype.hasOwnProperty.call(cfg, "hideOlderThanDays");
  // Which of the worktree chart's columns are drawn, also server-side and for the same reason: the reader can hide a
  // column in any browser and every one of them draws the same chart. The stored value is the columns to HIDE, so a
  // column the page adds later starts visible for a reader who has already hidden some; lib/chart-columns.js drops
  // ids it does not know, so a hand-edited typo cannot quietly hide the wrong cell.
  // A config with NO hidden-columns key has never expressed a preference, so it gets DEFAULT_HIDDEN_COLUMNS — empty
  // today, because the owner column hides itself from the rows (public/app.js `ownerMatters`) rather than from a
  // default. A key that is present (even an empty array) IS a preference and is taken as written. Nothing is written
  // for the default: the file stays keyless until the reader moves a switch, which is what "no record migration"
  // means here.
  cfg.hiddenColumns = cfg.hiddenColumns == null ? DEFAULT_HIDDEN_COLUMNS.slice() : chartColumnsFrom(cfg.hiddenColumns);
  // THE PANEL'S OWN LOOKS: the project theme colours (Ctrl+click a project's title row), the console's text size and
  // weight, the console's row spacing, the add-agent bar's green and place, and the command card's numbers. They used
  // to live in localStorage only, which is per origin - the board reopened on 0.0.0.0, localhost or 127.0.0.1 lost
  // them, and a browser that keeps no site data lost them every time. They are the reader's picture of the whole
  // panel, so they live here. ABSENT stays absent: `looksFrom` answers null for a file with no `looks` key, and null
  // is what the page reads as "the server has none, take this browser's once" (the one-time adoption in
  // public/core/looks.js). WHICH fields the file speaks about travels beside it (`looksHeld`), because a complete
  // record and a record that has never been asked about the bar's green are different facts: the second may be
  // adopted from a browser's cache once, the first never. A key that IS present is normalised, so a hand edit cannot
  // put a size this panel cannot draw into the line the picker shows.
  const looksRaw = cfg.looks;
  cfg.looks = looksFrom(looksRaw);
  cfg.looksHeld = looksHeld(looksRaw);
  cfg.projects = Array.isArray(cfg.projects) ? cfg.projects : [];
  if (!cfg.defaultCwd) cfg.defaultCwd = cfg.projects[0]?.path || process.cwd();
  // "all": keep every project fresh, whether or not anyone is looking at it. "visible": the page reports which
  // project sections are on screen and only those are re-read - with ~100 projects that is most of the git work
  // the board does. The setting lives in this file so it survives a restart and applies to every browser.
  cfg.scanMode = String(cfg.scanMode || "all").toLowerCase() === "visible" ? "visible" : "all";
  // The two-tier gate (lib/tiers.js). A repo whose last commit is older than `tierDays` stops being polled: it
  // is checked by one signal read once an hour, staggered across the hour in `tierBuckets` slices of
  // `tierCheckSeconds` each, and a change (or the reader opening the project) promotes it for one full probe.
  // The knob that decides a repo is old, and the shape of its hour. They live in config.json so a test can run
  // the rotation on seconds instead of waiting for the wall clock; lib/tiers.js owns the arithmetic.
  cfg.tierDays = Math.max(1, Number(cfg.tierDays) || 7);
  cfg.tierBuckets = Math.max(1, Math.floor(Number(cfg.tierBuckets) || 60));
  cfg.tierCheckSeconds = Math.max(1, Number(cfg.tierCheckSeconds) || 60);
  // Whether an agent may take a tree off this disk by itself once the work has landed: Settings → Board → Agents
  // clean up. It is a VETO above every project, so it can only CLOSE the door — a project still needs its own
  // `releaseWorktrees: true` — and a missing key reads as ON, which is what an install written before this row did.
  cfg.agentCleanup = agentCleanupFrom(cfg.agentCleanup);
  // How often the panel asks the reader before a change to an initiative: `all` (every create, edit, attach and
  // detach), `remove`, `own`, or `none` (lib/initiative-permissions.js owns the four and the decision). A missing key
  // reads as `all`, so an install written before this setting asks rather than assumes. The key is not written for the
  // default: the file stays keyless until the reader moves the select, and the setting applies live (the route reads
  // this object on every request).
  cfg.initiativePermissions = initiativeTierFrom(cfg.initiativePermissions);
  // The order the Initiatives tab draws in: `recency` (sort the unpinned cards by last modification when the tab is
  // entered) or `position` (the reader's own arrangement). lib/initiative-view-order.js owns the two and the default,
  // which is `recency`; the key is not written for the default, so the file stays keyless until the header switch is
  // pressed. Read live on every request, like the tier.
  cfg.initiativeOrder = initiativeOrderModeFrom(cfg.initiativeOrder);
  // The order the Links tab draws in: `edited` (newest change first) or `created` (newest filed first).
  // lib/link-view-order.js owns the two and the default, which is `edited`; the key is not written for the default, so
  // the file stays keyless until the control is pressed. Read live on every request, like the tier.
  cfg.linksSort = linkSortModeFrom(cfg.linksSort);
  // The Matrix bridge the Gateway tab starts. Paths and a room id ONLY: the password lives in bridge.env beside
  // the script, and neither this server nor the page ever reads that file (lib/matrix-bridge.js states the rule
  // and existsSync is the whole of what it does with the path). A missing block normalises to empty strings, so a
  // fresh clone's tab says "not configured" instead of inventing a path that belongs to one machine.
  cfg.matrix = matrixConfig(cfg.matrix);
  // ---- where the panel keeps things ----------------------------------------------------------------
  // Two directories, resolved once, here, by lib/paths.js — and every state file derived from the data one.
  // This used to be eleven separate `path.dirname(CONFIG_PATH)` lines, which put the job store, the assistant,
  // the TODOs, the naming ledger, the labels and the push-guard record INSIDE the checkout: a fresh clone opened
  // on an empty board, a re-clone lost the history, and `git status` could never be trusted to be about the code.
  //
  // `dataDir` is the durable half (default `~/.wag`), `scratchDir` the throwaway half (default `<os tmpdir>/wag`).
  // Explicit `dataDir` / `scratchDir` keys win, then WAG_HOME / WAG_SCRATCH, then those defaults — and the source
  // of each travels with it, so the Settings row can answer "why is my board empty" without a docs hunt.
  //
  // A config that names one of these files itself still wins (that is how a sandbox points at its own store); the
  // rest follow it, which is the behaviour every existing `PANEL_CONFIG` sandbox relies on.
  //
  // A PANEL_CONFIG instance that names no `dataDir` is a second instance, and it keeps its own folder: it resolves
  // to `<dir of its config>/logs` (flat, as it always did) and ignores WAG_HOME / WAG_SCRATCH. Resolving it to the
  // shared `~/.wag` instead would point every verify tool and test sandbox at the reader's live job store.
  const dirs = resolveDirs({ config: cfg, configSource: CONFIG_FILE.source, configDir: CONFIG_DIR });
  cfg.dataDir = dirs.dataDir;
  cfg.dataDirSource = dirs.dataSource;
  cfg.dataLayout = dirs.dataLayout;
  cfg.scratchDir = dirs.scratchDir;
  cfg.scratchDirSource = dirs.scratchSource;
  // THE THIRD ROOT (queue row 1453): the caches a warm start replays, kept out of the throwaway scratch tree and
  // pruned by size. Resolved before statePaths so the two warm-start files below derive from it.
  cfg.cacheDir = dirs.cacheDir;
  cfg.cacheDirSource = dirs.cacheSource;
  Object.assign(cfg, statePaths(cfg));
  // The assistant's `assistant` block is an optional set of knobs (mode, model, rule escalations) that the page can
  // also change at runtime. It is not a path, but it is read by the same callers, so it is resolved here too.
  cfg.assistant = cfg.assistant && typeof cfg.assistant === "object" ? cfg.assistant : {};
  // `assistant.cwd` (lib/assistant.js) defaults to `assistant-cwd` beside `assistantFile`, so it follows this store
  // into the data directory with no extra key: state, not source, and never a folder inside the checkout.
  // The locks, the parent book, the steward's plan files (`stewardDir`) and its questions ledger, the model prices, the
  // push-guard record, the host mappings and the branch-parent ledger are state like everything above: lib/paths.js
  // derives every one of them beside the job store, so they follow it into the data directory.
  // `steward.prodBranch` names the one branch a roll-up must never be done inline: production is handed to a worker
  // (or a TO), never merged by editing a tree. null means this project has no such branch.
  cfg.steward = cfg.steward && typeof cfg.steward === "object" ? cfg.steward : {};
  if (!("prodBranch" in cfg.steward)) cfg.steward.prodBranch = null;
  cfg.stewardRefreshSeconds = Number(cfg.stewardRefreshSeconds) > 0 ? Number(cfg.stewardRefreshSeconds) : 300;
  // Where each project's branches and pull requests live (lib/hosts.js). The live file (`hostsFile`) is reader-edited state,
  // so lib/paths.js puts it beside the job store above, and not in projects.json, which the discovery sweep rewrites every
  // pass. The SEED is the opposite: it ships with the code (hosts.seed.json next to this file) and supplies defaults the
  // live file overrides.
  if (!cfg.hostsSeedFile) cfg.hostsSeedFile = path.join(HERE, "hosts.seed.json");
  // Whether a branch may exist on a REMOTE at all: the setting the reader's permission box writes, and what the
  // installed pre-push guard reads. local-only by default — a value that cannot be read falls back to it rather
  // than to a permissive one.
  cfg.remoteBranchPolicy = policyFrom(cfg.remoteBranchPolicy);
  // How long a parked remote-write question waits before it is denied: the guard's own poll window as well, since
  // the panel hands it this number at install time.
  cfg.remoteWriteSeconds = Number(cfg.remoteWriteSeconds) > 0 ? Math.min(3600, Number(cfg.remoteWriteSeconds)) : 300;
  return cfg;
}

// Write one setting into the panel's own config.json, leaving every other key exactly as it was. Only the key being
// changed is written: dumping the in-memory config would bake computed defaults into the file.
//
// `config.json` is read by more than this writer: the next settings route, a harness, the reader's own editor, and
// a poller beside it. Writing it IN PLACE truncates the file before the new bytes land, so a reader that gets there
// in between parses an empty or half-written file and throws `Unexpected end of JSON input` — a torn read that
// looks like the READER's bug, which is how this class of defect hides. A sibling temp file plus a rename fixes it:
// the rename is atomic on this filesystem precisely because the temp file is in the SAME directory (a different
// directory could be a different volume, and a cross-volume move is a copy), so every reader sees the whole old file
// or the whole new one and never a third thing. The bytes, the key order and the 2-space formatting are unchanged —
// only HOW the file is replaced is.
const CONFIG_WRITE_TRIES = 40;
const CONFIG_WRITE_RETRY_MS = 1;
// The codes Windows reports for "somebody else has this file open": EPERM for the plain concurrent read, EBUSY for a
// handle that cannot be deleted at all, EACCES for a file marked read-only.
const CONFIG_WRITE_BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);

let configWriteSeq = 0;
async function writeConfigAtomic(text) {
  // A name of this process's own, so two saves racing in one panel cannot write the same temp file, and it ends in
  // `.tmp` so a run that dies between the write and the rename leaves something nobody mistakes for the config.
  const tmp = path.join(CONFIG_DIR, `${path.basename(CONFIG_PATH)}.${process.pid}.${++configWriteSeq}.tmp`);
  await writeFile(tmp, text, "utf8");
  // Windows refuses a rename whose DESTINATION another handle is reading, even when that handle is a plain
  // `readFile` — measured on this box, one reader looping over the target refused 244 of 300 replaces, and one handle
  // held open refused all 300, while the same loop against another file refused none. The read it competes with lasts
  // a fraction of a millisecond, so the refusal is TRANSIENT and a bounded retry is what turns it into a save that
  // lands: without it this fix would trade a torn read for a 500 on the save. A reader that holds the file open for
  // good (an editor, a `tail -f`) still exhausts the retries and gets the error, which is the honest answer — the
  // alternative is writing in place again and handing back the torn read. The budget is 40 attempts a millisecond
  // apart: measured under a reader looping over the target, every save landed in ~5-15 ms, and a reader that never
  // lets go costs that route at most ~40 ms before the error.
  let last = null;
  for (let attempt = 0; attempt < CONFIG_WRITE_TRIES; attempt++) {
    try {
      await rename(tmp, CONFIG_PATH);
      return;
    } catch (e) {
      if (!CONFIG_WRITE_BUSY.has(e && e.code)) {
        await unlink(tmp).catch(() => {});
        throw e;
      }
      last = e;
      await new Promise((r) => setTimeout(r, CONFIG_WRITE_RETRY_MS));
    }
  }
  await unlink(tmp).catch(() => {});
  throw last;
}

async function patchPanelConfig(patch) {
  let raw = {};
  try {
    raw = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch {
    raw = {};
  }
  Object.assign(raw, patch);
  await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
}

let config = await loadConfig();
// The fully normalised level, now that the file has been read through loadConfig's own rules.
logger.setLevel(config.logging.level);
// ---- the class this process runs at, claimed before the loop-lag sampler takes its first sample ---------------
// Order matters: the sampler below stamps every stall line it writes with the process's CPU use, and a line written
// before the claim would describe a class the panel is not going to run at. A typo in the setting was already
// reported by loadConfig; this warns once more only when the value could not be used at all.
if (config.processPriorityNote) logger.warn(`process priority: ${config.processPriorityNote}`);
const processPriority = claimProcessPriority(config.processPriority);
// The loop-lag sampler: one timer, and the only thing that turns "the page stopped answering" into
// evidence — the panel serves every request from one event loop, so a stall here delays every
// handler behind it. Stall lines carry the activity breadcrumb the scan passes set
// (lib/loop-lag.js), and GET /api/diagnostics reports the rolling stats.
// How long the GC itself held the loop. The sampler's CPU evidence already separates a held loop from a suspend;
// this separates a GC pause from synchronous JS inside that class, which is the difference between "our code is slow"
// and "the heap is being collected". Best effort: a runtime without `gc` entries leaves the sampler with CPU alone.
let gcTotalMs = 0;
try {
  const gcObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) gcTotalMs += Number(entry.duration) || 0;
  });
  gcObserver.observe({ entryTypes: ["gc"] });
  gcObserver.unref?.();
} catch {
  /* no GC entries here: cpuMs still labels the pause */
}

const holds = createHoldFinder({
  thresholdMs: 500,
  findingMs: 500,
  phases: syncTiming,
  marks: syncTiming,
  mono: realMonotonicMs,
});

// THE STACK BEHIND EVERY HOLD (queue row 1758). The phase readout says which wrapped call was open; this says which
// code was RUNNING, which is the one question a hold of unknown shape leaves open - the 710 ms pause that named 1
// percent of itself. It is V8's own CPU profiler (lib/loop-lag.js `createLoopStackSampler`), armed at 1 ms and
// rotated every 10 s so its buffer never grows; the cost measured on this host is 1.3 percent of one core. A runtime
// without the inspector, or a profiler that will not start, leaves the panel exactly as it was: `start()` reports
// false and every hold's frames are null.
const loopStacks = createLoopStackSampler({ intervalUs: 1000, rotateMs: 10_000 });
void loopStacks.start().then((armed) => {
  if (!armed) logger.warn(`loop hold stacks: the profiler did not arm, holds stay named by phase only (${loopStacks.stats().error || "no inspector"})`);
});

const loopLag = createLoopLag({
  warnMs: config.logging.stallWarnMs,
  // A HOLD IS MEASURED AS TICK LATENESS, SO THE TICK HAS TO BE FINER THAN THE HOLD FLOOR (queue row 1661). A block
  // that begins just after a tick and lasts 600 ms leaves a tick that was due 250 ms in arriving only ~350 ms late -
  // under the 500 ms floor, and the hold would be missed. At 100 ms the underestimate is at most 100 ms, so every
  // 600 ms block registers at 500 ms or more and the floor means what it says. Four extra timer wakeups a second, each
  // a handful of microseconds of CPU, is the whole cost.
  sampleMs: 100,
  // EVERY HOLD IS THE FINDER'S, not only the ones the stall warning names (queue row 1661). The sampler has always been
  // the only thing that sees a blocked loop; the finder is what turns that into a record with the phase that was open
  // when the block began, how much of it any phase covered, and a FINDING when 500 ms or more passed with no phase at
  // all. It changes nothing the sampler counts.
  onHold: (evidence) => holds.observe(evidence),
  // THE STACK OF EACH HOLD (row 1758): the sampler is asked at the hold's own instants, and the promise it answers
  // with rides the evidence into the finder, which writes the frame chain as a second line.
  stackSampler: loopStacks,
  onStall: ({ ms, at, activity, kind, cpuPct }) =>
    logger.warn(`event loop stalled ${Math.round(ms)}ms (${kind}, cpu ${cpuPct}%, at ${new Date(at).toISOString().slice(11, 19)}Z, activity: ${activity})`),
  // A wall-clock jump or a system suspend is not a held loop: say so with both clocks and the
  // process uptime captured at detection, so the unexplained long gap can be told apart from a
  // genuine synchronous block instead of being reported as one. `mono` is a monotonic clock;
  // `uptime()` is captured with every sample. Tests inject a virtual clock and leave mono at the
  // wall clock for backward-compatible stall counting.
  mono: realMonotonicMs,
  gcMs: () => gcTotalMs,
  onPause: (evidence) => {
    const { wallMs, monoMs, uptimeSeconds, activity, kind, cpuPct } = evidence;
    logger.warn(`event loop pause classified ${kind}: wall ${Math.round(wallMs)}ms, monotonic ${Math.round(monoMs)}ms, uptime ${uptimeSeconds}s, cpu ${cpuPct}%, activity ${activity}`);
    // THE LOG LINE IS NOT THE BOARD (queue row 1570). A system-sleep gap longer than the rule's threshold is news the
    // assistant has to read in its digest, so the classifier's verdict goes down the same wake path every rule uses.
    // The gate (kind, threshold) is lib/assistant/wakes.js `sleepGapOf`'s, not this callback's: a clock jump, a held
    // loop and a descheduled process all reach here and none of them is a host that slept.
    noteHostSleep(evidence);
  },
});
loopLag.start();
// ---- one panel per port, asked before this one touches anything ----------------------------------
// Before the data directory is created, the store migrated or a single job read: a second copy of this panel (or a
// sandbox started on the reader's port) has to stop HERE, not after it has loaded the reader's jobs.json. On Windows
// a 127.0.0.1 bind and a 0.0.0.0 bind share a port without an error, so the listen() below cannot be the guard
// (lib/port-guard.js has the measured case). A predecessor that is still letting go of the port is waited for.
{
  const holder = await portHolder({ port: config.port, host: config.host, waitMs: Number(process.env.PANEL_PORT_WAIT_MS ?? 5000) });
  if (holder) {
    writeSync(1, `${new Date().toISOString().slice(11, 19)} ${refusalLine(holder, config.port)}\n`);
    process.exit(1);
  }
}
// ---- both directories exist before anything writes into them --------------------------------------
// Nothing is created lazily any more: a boot that dies between "store opened" and "attachment saved" used to leave
// a half-made `logs/`, and the next boot could not tell that from a fresh install. `ensureDirs` is `mkdir -p`, so
// two panels racing on one data directory is a no-op rather than a failure.
const madeDirs = ensureDirs(config, { onLog: log });
for (const target of madeDirs.made) log(`created ${target}`);
log(`data directory: ${config.dataDir} (${config.dataDirSource}) · scratch directory: ${config.scratchDir} (${config.scratchDirSource}) · cache directory: ${config.cacheDir} (${config.cacheDirSource})`);
// ---- the one-time move off the checkout -----------------------------------------------------------
// An install that has been running from a checkout keeps its whole history in `<repo>/logs`. The first boot with a
// data directory that holds no store COPIES it across. Never moved, never deleted: a downgrade, a second build, or a
// reader who deliberately points PANEL_CONFIG at the old file all still find what was there. The line names the
// count and the directory so a board that comes up full of last week's cards is explainable from the log alone.
const stateMigration = migrateState({
  dataDir: config.dataDir,
  stateFile: config.jobsFile,
  legacyDir: path.join(CONFIG_DIR, "logs"),
  layout: config.dataLayout,
  // The three cache files row 1459 moved are copied into the cache root, not into `state/`: that is where the registry
  // and the tier book open them, so a copy beside the job store would be a file nothing reads.
  cacheDir: config.cacheDir,
  onLog: log,
});
// A second instance (PANEL_CONFIG, no dataDir) has nothing to move, and saying so on every sandbox boot is noise.
if (!stateMigration.migrated && stateMigration.reason && stateMigration.reason !== "no job store beside the checkout" && config.dataLayout !== "flat") {
  log(`state migration skipped: ${stateMigration.reason}`);
}
// Start the two size readings in the background so the first /api/state (and the first Settings open) finds a number
// waiting. They are async walks: a scratch folder holding a copied checkout must not hold up the listener.
void measureSize(config.dataDir).catch(() => {});
void measureSize(config.scratchDir).catch(() => {});
void measureSize(config.cacheDir).catch(() => {});
// What the data directory's own journal says about where its board came from. Read once, here: the journal only
// changes at boot, and /api/state is polled far too often to read a file for it.
const lastMigration = readMigrationJournal(config.stateDir).slice(-1)[0] || null;
// THE AUTH-HOLD BOOK, read before the scheduler can want it (queue row 1270). One line either way: the count it
// loaded, or the one reason it could not be read. A missing, unreadable or corrupt file is an empty book and a boot
// that continues, because a cache of a cooldown must never be what stops a panel starting.
loadAuthHolds({ file: config.authHoldsFile });
function poolOptions() {
  return {
    maxQueue: config.scanQueueMax,
    maxPerProject: config.scanQueuePerProject,
    starvationMs: config.scanStarvationMs,
    fairnessWindow: config.scanFairnessWindow,
  };
}
let pool = new Pool(config.threads, poolOptions());
const store = new Store();
// THE TREE LIST THE LAST SUCCESSFUL SCAN READ, placed before anything can be asked for it. The store starts empty at
// every boot; the scan that fills it takes seconds, and every agent whose `ownerPath` was not a row in the meantime was
// drawn in the unattached workspace and jumped to its worktree when the scan landed - ten or more cards doing it, which
// is the defect this file exists for (lib/tree-cache.js). Same keys, same paths, same branches as the scan will write,
// flagged `cached` so the page says the list is the cached one and the first fresh read of a path replaces it in place.
const treeCache = new TreeCache({ file: config.treeCacheFile, log });
// THE SHA EACH TURNOVER BRANCH LAST CARRIED. Loaded beside the tree cache, before any check can ask for it: a restart
// must still be able to report a branch deleted while the panel was down, and to follow one renamed then.
const turnoverTips = new TurnoverTips({ file: config.turnoverTipsFile, onLog: log });
const cachedTreeList = treeCache.read();
if (cachedTreeList?.trees?.length) {
  for (const p of cachedTreeList.projects || []) store.ensureProject(p);
  for (const t of cachedTreeList.trees) store.seedCached(t);
  log(`tree cache: ${cachedTreeList.trees.length} tree(s) ready from the last successful scan (read ${cachedTreeList.at}) - the first paint is already placed`);
}
// A tree's name is the panel's fact, never git's. The ledger of which trees have a name, who gave it and when
// (lib/tree-names.js) is read before anything can rename a tree and written the moment the panel learns one:
// at the cut for a tree this panel makes, at first sight for a tree that was already there.
const treeNames = new TreeNames({ file: config.treeNamesFile, log });
// Where each project's branches and pull requests live. The file is created on first boot (empty: the defaults are
// hosts.seed.json's) so the reader has something to edit, and lib/hosts.js merges the seed under it per host id and
// per project — a new seed record reaches this install without anybody merging JSON by hand.
const hosts = new Hosts({
  file: config.hostsFile,
  seedFile: config.hostsSeedFile || "hosts.seed.json",
  log: (line) => log(line),
});
const hostsFile = hosts.ensure();
for (const warning of hosts.doc().warnings) log(`hosts: ${warning}`);
// What each TREE is waiting on: the reviewer's re-check or the stage's own run, in durable state beside hosts.json,
// because a review loop outlives the job ring. A tree carries no pipeline and no rung; `Pipelines` is the PDL bundle,
// read where it is needed through lib/pipeline-source.js.
const treeWaits = new TreeWaits({ file: config.treeWaitsFile, log: (line) => log(line) });
const registry = new ProjectRegistry({
  getConfig: () => config,
  store,
  onLog: log,
  // Last successful sweep, so a restart opens on the board it had instead of "no git repos found". Resolved by
  // lib/paths.js — it used to default to a path relative to the process cwd, which a sandbox then shared with the
  // live board while its own seeded rows stayed invisible.
  cacheFile: config.projectsCacheFile,
  // Each repo's tier and the signal its hourly gate compares. Beside the projects cache and outside every
  // checkout: it is state, and a restart must resume the hour rather than re-probe the old fleet.
  tierFile: config.tiersFile,
});
let scheduler = new Scheduler({
  config,
  store,
  pool,
  registry,
  hosts,
  getProjects: () => projectsOf(registry),
  panelAgents: () => jobs.agentPaths(),
  panelThreads: () => jobs.panelRunThreads(),
  // Every worktree a listing turns up, before it becomes a row: the naming ledger's seeding (see seedTreeName).
  onWorktreeSeen: (project, tree) => seedTreeName(project, tree),
  // Every row a scan reads is recorded for the next boot (lib/tree-cache.js). Debounced, and written from the store's
  // own rows, so a row dropped from the board leaves the file on the next write and no call site has to remember it.
  onRowRead: () => {
    treeCache.schedule(store);
    noteCachedRowsRead();
  },
  // A pass that enumerated every project's tree list just finished. The page's one row rule is gated on it (a card may
  // fall to the unattached list only after a completed scan), so it is pushed the moment it happens.
  onScanComplete: (info) => broadcastTreeList(info),
  // What the page has on the loop right now (lib/interactive-traffic.js): the heavy-scan admission gate reads it.
  traffic: interactiveTraffic,
  // The turnover registry's dead-branch prune (lib/turnover-prune.js): one read per project per turnoverPruneSeconds,
  // through the same writer a reader's save uses, journalled for each dropped branch and its key.
  pruneTurnover: (project) => pruneTurnoverForProject(project),
  // THE TURNOVER CHECK (queue row 1217): resolve every named branch (or its recorded tip) and stamp what it resolves
  // to, so the state read presents a checked fact. One read per project per 30s, shared with the prune above; the
  // stamp is what /api/state and jobs.turnoverBranchFor read between passes.
  checkTurnover: (project) => checkTurnoverRefs(project),
  // The daily hygiene pass (lib/auto-cleanup.js): a plan of the landed trees past the age floor, journaled as
  // "would remove N" unless the reader turned `autoCleanup` on, in which case it is applied removals-only.
  autoCleanup: (project) => autoCleanupForProject(project),
});

// The one settings save that cannot be a plain write: the General tab's worker count replaces the scan pool while
// the fleet is being scanned. `pool` is this file's binding and the scheduler holds a reference to it, so the swap
// stays here and routes/settings.js asks for it by name. RETIRE, never close: `close()` terminates workers mid-scan,
// while a retiring pool refuses its queue (the next pass re-requests those rows) and lets the scans it holds finish
// before its threads go.
function rebuildPool(threads) {
  const retired = pool;
  pool = new Pool(threads, poolOptions());
  if (scheduler) scheduler.pool = pool;
  retired.retire();
}

const clients = new Set();

// What /api/diagnostics reports about the page's own connection: connect/disconnect counts, the
// last snapshot build, write errors, and the recent slow requests — the frontend's yellow dot,
// made countable.
const streamMetrics = { connected: 0, disconnected: 0, writeErrors: 0, backpressureDrops: 0, bootSuppressed: 0, lastConnectAt: null, lastDisconnectAt: null, lastDisconnectHeldMs: null, lastSnapshot: null };
const slowRequests = [];
const SLOW_REQUESTS_KEPT = 20;

// What the page's own recorder posted (lib/client-log.js): console warnings/errors and uncaught errors, bounded and
// rate-limited. The mirror line puts a rate-limited copy in the rotating server log, because that is where a reader
// looks after a restart; the ring in /api/diagnostics is the full answer. The sink is the durable half: errors and
// rejections survive a crash in a capped client.log beside the server's own (lib/client-log-file.js).
const clientLogFile = createClientLogFile({ file: path.join(config.logsDir, "client.log") });
const clientLog = createClientLog({
  mirror: (line) => logger.warn(line),
  sink: (entry) => clientLogFile.append(entry),
});

// ---- memory observability ------------------------------------------------------------------------------------
// /api/diagnostics already reported RSS; a heap climb is what actually killed the panel (2026-11-28: ~3944 MB
// heap, exit 134), so report the heap split and the sizes of the structures that can grow. The same sizes are
// what the one high-water warning names, so the line that fires says WHICH structure was largest at the time.
// Nothing here restarts or kills: the point is to make the next climb visible before it OOMs.
//
// THE SIZES ARE BYTES, AND THE LINE IS ON A CLOCK (queue row 1641). `retained` used to be ENTRY COUNTS, so the one
// warning a climb produces read "largest retained structure: clientRowPrints (669)" - which names a map but no
// size, and 669 row prints can be 40 KB or 40 MB. Every entry below is now BYTES (see lib/activity.js's keyBytes
// for the method), and `memoryWatch.line()` writes one plain memory line every 60 s: a climb is a slope, and a
// single line at the mark cannot tell a reader how fast it got there.
const ENTRY_OVERHEAD_BYTES = 64;
const utf16Bytes = (value) => (typeof value === "string" ? value.length * 2 : 0);
function setBytes(set) {
  let total = 0;
  for (const value of set) total += utf16Bytes(value) + ENTRY_OVERHEAD_BYTES;
  return total;
}
// key -> small string (a print, a status): both halves are retained, so both are counted.
function smallMapBytes(map) {
  let total = 0;
  for (const [key, value] of map) {
    total += utf16Bytes(key) + ENTRY_OVERHEAD_BYTES + utf16Bytes(value);
  }
  return total;
}
// A job card's weight is its console: the lines array is what a long run keeps, and it is what a soak grows.
// `lines` entries are { kind, text } records (lib/jobs.js), and a legacy `json` field is counted only if present.
function jobRecordBytes(job) {
  if (!job || typeof job !== "object") return 0;
  let total = ENTRY_OVERHEAD_BYTES + utf16Bytes(job.prompt) + utf16Bytes(job.title) + utf16Bytes(job.result);
  const lines = Array.isArray(job.lines) ? job.lines : [];
  for (const line of lines) {
    if (typeof line === "string") total += utf16Bytes(line);
    else if (line && typeof line === "object") total += ENTRY_OVERHEAD_BYTES + utf16Bytes(line.text) + utf16Bytes(line.json);
  }
  return total;
}
function jobsStoreBytes() {
  let total = 0;
  for (const job of jobs.jobs.values()) total += jobRecordBytes(job);
  return total;
}
// The MB split /api/diagnostics has always reported. Kept as MB because the header's readout is MB; the LINE and
// the warning use the byte-precise formatter in lib/memory-watch.js.
function memoryReport() {
  const m = process.memoryUsage();
  const mb = (n) => Math.round((Number(n) || 0) / 1048576);
  return {
    heapUsedMB: mb(m.heapUsed),
    heapTotalMB: mb(m.heapTotal),
    rssMB: mb(m.rss),
    externalMB: mb(m.external),
    arrayBuffersMB: mb(m.arrayBuffers),
  };
}

// THE MEASUREMENT IS CACHED FOR FIVE SECONDS. /api/diagnostics is a read the header polls, and walking 120 job
// records on every poll is work the readout must not cost; the one-shot high-water warning takes the same value.
//
// ONE SHAPE FOR A BOUNDED MAP (queue row 1689): `{ bytes, count, cap }`, the shape lib/memory-watch.js normalises and
// the warning prints as "N entries, K over the M bound". Bytes alone cannot answer "is this map bounded, and how close
// is it?" - a 4.8 MB ledger is a fleet of 600 rows on one board and a leaked ledger on another. The bounds are the
// ones each structure is already held to, never a figure invented to make the report uniform:
//   activity.memo     the cap derived from the rows the panel serves (lib/activity.js memoCapFor)
//   activity.touched  the session cap the touched read is bounded by (TOUCHED_MAX_SESSIONS)
//   clientRowPrints   the store's own rows - every row the board serves holds one print, and a frame rebases the
//                     ledger wholesale, so the row count IS the bound
//   jobs.store        has NO bound in memory and therefore keeps the flat byte figure: KEEP_JOBS caps the file it
//                     persists (lib/jobs/persist.js), not the Map it holds, and a card is only removed by a reader's
//                     clear or a restart. A cap here would be the fabricated field this report refuses.
let retainedMemo = { at: 0, value: null };
function retainedSizes() {
  const now = Date.now();
  if (retainedMemo.value && now - retainedMemo.at < 5000) return retainedMemo.value;
  const a = activityStats();
  const value = {
    "activity.memo": { bytes: Number(a.memoBytes) || 0, count: Number(a.memoKeys) || 0, cap: Number(a.memoCap) || 0 },
    "activity.touched": {
      bytes: Number(a.touched?.bytes) || 0,
      count: Number(a.touched?.sessions) || 0,
      cap: Number(a.touched?.sessionCap) || 0,
    },
    "jobs.store": jobsStoreBytes(),
    checkedAnswers: setBytes(checkedAnswers),
    pendingChecked: setBytes(pendingChecked),
    jobStatusSeen: smallMapBytes(jobStatusSeen),
    jobTreeMisses: smallMapBytes(jobTreeMisses),
    heldFailureLogged: smallMapBytes(heldFailureLogged),
    clientRowPrints: { bytes: smallMapBytes(clientRowPrints), count: clientRowPrints.size, cap: store.rows.size },
  };
  retainedMemo = { at: now, value };
  return value;
}

const memoryWatch = createMemoryWatch({
  thresholdBytes: HIGH_WATER_BYTES,
  retained: retainedSizes,
  warn: (line) => logger.warn(line),
});
let memoryWatchTimer = null;
function startMemoryWatch() {
  if (memoryWatchTimer) return;
  // One tick, two answers: the 30 s high-water check, and the 60 s memory line a soak is read from. The line is an
  // info line on the same timer so a quiet panel still writes exactly one a minute and nothing else.
  let ticks = 0;
  memoryWatchTimer = setInterval(() => {
    memoryWatch.check();
    ticks += 1;
    if (ticks % 2 === 0) logger.info(memoryWatch.line());
  }, 30_000);
  memoryWatchTimer.unref?.();
}

// Snapshot cache (lib/snapshot-cache.js). Building the whole board costs 300-585ms and the
// board polls /api/state far more often than anything changes. `build` is the existing
// snapshotBody wrapped in sync-timing so real builds still show up in diagnostics. Any state
// change bumps the generation through invalidateSnapshot(); a plain heartbeat never does, so the
// cache survives the quiet polls that justify it. `snapshot()` below returns the cached object.
// snapshotBody is a hoisted function declaration, so it is safe to reference here.
//
// THE BOARD THE LAST PROCESS ASSEMBLED, READ BEFORE ANYTHING CAN ASK FOR IT (queue row 1312). `snapshotBody` builds
// from scratch every time and keeps nothing across a restart, so a boot paid the whole assembly before /api/state
// could answer: 11023 ms for the first build of a boot against a median of 1371 ms for every later one. The file read
// here is state of the same shape the tree cache is (createSnapshotFile in lib/snapshot-cache.js): written when the
// board changes, on its own throttle, and read here once. Nothing is built for it, and a file that cannot be trusted is
// ignored by its reader, with the reason in the log, so the boot falls back to the build it always did.
const snapshotFile = createSnapshotFile({ file: config.snapshotCacheFile, log });
// THE TEXT IS ASSEMBLED IN PARTS, NOT SERIALISED WHOLE (queue row 1352, plan item 1). This board is 6.0 MB over 132
// projects and 701 rows, of which the projects are 4.4 MB; a write moves one project, and the frame used to be
// re-serialised from the first byte to the last for it. lib/frame-parts.js keeps one blob per project, keyed on the row
// prints the push path already keeps (`snapshotRowPrints`), and re-makes only the blobs whose prints moved - so the text
// of a one-project change is 131 reused blobs plus one written one. Measured on the captured board: 135 ms through
// stringifyInChunks against 15 ms through the parts, and the bytes are byte-identical to JSON.stringify of the same
// value (test/frame-parts.test.js holds the two together). The chunked writer is therefore not on this path any more:
// nothing here stringifies more than one project (906 KB at the largest, 4 ms), so there is no turn left to yield.
//
// A FULL REBUILD IS THE FALLBACK AND IT IS THE PANEL'S OLD FRAME: a value the parts module cannot vouch for, or a build
// with no prints, answers one JSON.stringify - the same bytes, box to box.
const snapshotFrameParts = createFrameParts();
// THE PRINTS A FRAME BUILD IS HANDED (queue row 1822). Both text builders used to serialise every row again just to
// learn whether the blob they held still described it - a third full pass of the same strings on a push that builds a
// full frame. A caller that has already measured this state's rows (the push, whose ledger it is) hands them in
// through `withFramePrints`, and the builders read them instead. The wrapper is SYNCHRONOUS by construction: the
// prints belong to the state the caller measured, and no store can be written between the call and its return, so
// nothing inside it can be looking at a different board. A row the map does not carry is still serialised by
// lib/frame-parts.js itself (an unvouched project is re-serialised, never reused), so a wrong map costs bytes, never
// a stale blob.
let framePrints = null;
function withFramePrints(prints, build) {
  const held = framePrints;
  framePrints = prints || null;
  try {
    return build();
  } finally {
    framePrints = held;
  }
}
const snapshotPartsText = (value) => snapshotFrameParts.textFor(value, { prints: framePrints || snapshotRowPrints(value) });
const snapshotCache = createSnapshotCache({
  build: () => syncTiming.measure("snapshot construction", snapshotBody),
  // THE ASYNC PATH BUILDS IT IN TWO TURNS (queue row 1641): the core, a turn for the loop, the panes. Same object, same
  // key order, same bytes (`snapshotBodyAsync` in the build section below); what changes is that the loop is never held
  // for the whole assembly.
  buildAsync: snapshotBodyAsync,
  serialize: snapshotPartsText,
  assemble: snapshotPartsText,
  // Every committed text goes past the state-directory writer, which decides on its own throttle whether it is worth
  // a write (120 s and a changed text: SNAPSHOT_WRITE_INTERVAL_MS).
  persist: (text, at) => snapshotFile.schedule(text, at),
});
const persistedSnapshot = snapshotFile.read();
if (persistedSnapshot && snapshotCache.seedText(persistedSnapshot)) {
  log(
    `snapshot cache: the board the last build assembled is ready from ${snapshotFile.file} ` +
      `(${(persistedSnapshot.bytes / 1048576).toFixed(1)}MB, built ${persistedSnapshot.at}, ${Math.round(persistedSnapshot.ageMs / 1000)}s old) ` +
      `- the first paint is that frame, marked cached with its age, and the fresh build runs behind it`,
  );
}
// The board frame's own cache, on the same invalidation. `/api/board` and the stream's first frame used to rebuild
// and stringify 1.8 MB per request: 78ms with the loop free, 4.9s measured while a scan held it. `invalidateSnapshot`
// bumps both generations, so the compact frame can never describe a state the full snapshot has already left.
//
// The same parts assembly, its own memory: this frame carries the projects and their rows too (3.4 MB of the 6.0 MB
// snapshot on this board), so a board frame is the projects' blobs plus the tree list, and a one-project change writes
// one blob here as well. Its own instance, not the snapshot's: the two caches are invalidated together but each answers
// from what it last committed, and a shared cache would have one frame reusing the other's blobs mid-build.
const boardFrameParts = createFrameParts();
const boardPartsText = (value) => boardFrameParts.textFor(value, { prints: framePrints || snapshotRowPrints(value) });
const boardCache = createSnapshotCache({
  build: () => syncTiming.measure("board construction", boardSnapshot),
  // THE BOARD IS BUILT ACROSS TURNS TOO (queue row 1819): the same walk as `boardSnapshot`, one step per turn budget,
  // so the 333 ms p50 this frame cost on one unbroken turn is spread over the turns the loop gives back. The object is
  // the same one `boardSnapshot` returns, filled in the same order - `boardBodyAsync` below states the rule.
  buildAsync: boardBodyAsync,
  serialize: boardPartsText,
  assemble: boardPartsText,
});

// ---- THE INVALIDATION COALESCES (queue row 1819) ------------------------------------------------
//
// WHAT WAS WRONG. `invalidateSnapshot` bumped BOTH caches' generations on every event. A generation is not a count of
// news - it is the cache's "what I hold is out of date" signal - so bumping it per frame made every read a miss, and a
// hit became impossible: on 3.92.11 the board cache reported 112,916 invalidations against 115 misses and ZERO hits,
// and on 3.92.14 the same shape read 4,466 invalidations against 5 misses and ZERO hits after 133 s of uptime (33
// bumps a second). What a miss costs is not free: a /api/state poll that found the OBJECT stale built the whole board
// on the request's own turn (`syncTiming` "snapshot construction" p50 368 ms, max 2093 ms on that reading), and the
// board cache could never answer with the bytes it had just built because the next frame had already moved the number
// again.
//
// WHAT IT IS NOW. A store emit or a client frame MARKS the board dirty and stops there. One timer per floor interval
// (`snapshotRefreshFloor`, the same 3000 ms idle / 10000 ms during a full scan the refresh itself pays) turns the
// pending mark into ONE generation bump, so a burst of a thousand row frames costs one bump and one rebuild - "at most
// one rebuild per floor interval", which is what the floor was already trying to say. A second mark while the timer is
// armed adds a number and nothing else; the accumulator is what the diagnostics print as `maxMarksPerBump`, so the
// coalescing is a readout rather than a claim.
//
// A WRITE STILL BUMPS AT ONCE (`{ flush: true }`). A save, a job STATUS move, a turnover stamp and the eps sample all
// drop the answered text on their way through, and the read after them must build the board the write left - those
// callers cancel the pending bump and take it now. They are rare by nature (one per press, one per status move); a
// frame is not, and that split is the whole reason the counter used to move 33 times a second.
//
// THE TIMER BUMPS WHETHER OR NOT ANYONE IS READING. It has to: a panel with no tab attached collects marks, and a read
// arriving twenty minutes later must not find the cache "current" because the bump it was waiting for never needed a
// reader. A bump is two integer increments, so an idle window costs one of them per floor.
let snapshotDirty = false;
let snapshotDirtySince = 0;
let snapshotInvalidationTimer = null;
let snapshotBumpAt = 0;
let snapshotMarksThisWindow = 0;
// WHEN SOMETHING LAST ASKED TO DRAW THE BOARD. A rebuild is scheduled from the bump only while a reader is about: a
// panel nobody is watching must not pay one build per floor forever, and a panel being polled wants the frame committed
// right after the bump rather than half a floor behind it (see bumpSnapshotGeneration).
let snapshotReadAt = 0;
function noteSnapshotRead() {
  snapshotReadAt = Date.now();
}
const snapshotInvalidation = {
  marks: 0,
  bumps: 0,
  flushes: 0,
  maxMarksPerBump: 0,
  dirty: false,
  dirtyForMs: 0,
  bySource: {},
  lastBumpAt: null,
};
function bumpSnapshotGeneration() {
  snapshotCache.invalidate();
  boardCache.invalidate();
  snapshotBumpAt = Date.now();
  snapshotInvalidation.bumps += 1;
  if (snapshotMarksThisWindow > snapshotInvalidation.maxMarksPerBump) {
    snapshotInvalidation.maxMarksPerBump = snapshotMarksThisWindow;
  }
  snapshotMarksThisWindow = 0;
  snapshotInvalidation.dirty = false;
  snapshotInvalidation.dirtyForMs = 0;
  snapshotInvalidation.lastBumpAt = new Date(snapshotBumpAt).toISOString();
  snapshotDirty = false;
  snapshotDirtySince = 0;
  // THE BUMP AND THE REBUILD ARE ONE EVENT, NOT TWO CLOCKS. The refresh has its own floor and it used to fire wherever
  // that floor happened to land relative to the bump, which on a busy board was just BEFORE the next bump: the text
  // committed at generation G and was made stale a moment later by the bump to G+1, so a reader polling every two
  // seconds almost never found a current text (board `textHits` 0 against 115 misses on 3.92.11, and 1 against 16 on
  // 3.92.14 in this row's own reading). Scheduling the rebuild from the bump puts the commit at the START of the fresh
  // window instead of the end: the readers that poll during the rest of the floor are answered from the cache, which is
  // the whole point of having one. It is not an extra build - the refresh already fired once per floor - and it is
  // skipped entirely when nothing has read the board for two floors, so an unwatched panel still builds nothing.
  if (snapshotReadAt && Date.now() - snapshotReadAt <= 2 * invalidationFloorMs() && typeof scheduleSnapshotRefresh === "function") {
    scheduleSnapshotRefresh(true);
  }
}
function invalidationFloorMs() {
  // THE FLOOR IS THE PANEL'S OWN (3000 ms idle, 10000 ms during a full scan), read at arm time. The try is for one
  // window only: the two constants are declared further down this file (the refresh floor, queue row 1345), and a mark
  // that lands during boot - the eps ring's first sample is one - would otherwise read them before their declaration
  // and throw. An early mark waits the idle floor and is corrected by the next one, which is what a boot wants anyway.
  try {
    return snapshotRefreshFloor();
  } catch {
    return 3000;
  }
}
function armSnapshotInvalidation() {
  if (snapshotInvalidationTimer) return;
  // The wait is what is LEFT of the floor, measured from the last bump, so a burst that starts just before the floor
  // expires is not made to wait a whole second one.
  const wait = Math.max(25, invalidationFloorMs() - (Date.now() - snapshotBumpAt));
  snapshotInvalidationTimer = setTimeout(() => {
    snapshotInvalidationTimer = null;
    if (!snapshotDirty) return;
    bumpSnapshotGeneration();
  }, wait);
  if (typeof snapshotInvalidationTimer.unref === "function") snapshotInvalidationTimer.unref();
}
// `why` names the emitter (a frame type, `store:<type>`, `write`, `jobs-status`, `eps`) so the diagnostics can say
// WHICH source a burst came from instead of only how many there were. `flush` is the write path's: a drawn value the
// read after it must see now rather than at the next floor.
function invalidateSnapshot({ why = "emit", flush = false } = {}) {
  snapshotInvalidation.marks += 1;
  snapshotMarksThisWindow += 1;
  const key = String(why || "emit");
  snapshotInvalidation.bySource[key] = (snapshotInvalidation.bySource[key] || 0) + 1;
  if (flush) {
    if (snapshotInvalidationTimer) {
      clearTimeout(snapshotInvalidationTimer);
      snapshotInvalidationTimer = null;
    }
    snapshotInvalidation.flushes += 1;
    bumpSnapshotGeneration();
    return;
  }
  if (!snapshotDirty) {
    snapshotDirty = true;
    snapshotDirtySince = Date.now();
  }
  snapshotInvalidation.dirty = true;
  snapshotInvalidation.dirtyForMs = Math.max(0, Date.now() - snapshotDirtySince);
  armSnapshotInvalidation();
}

// ---- THE POLLED READS: ONE ANSWER PER KEY, AND A SECOND POLL WAITS FOR IT (queue row 1287) ----------------------
// What the reader's log showed was not one slow route: four pollers asked four routes on clocks of 4 s and 5 s, each
// route folded a store to answer a list, and on one event loop the reads queued behind each other until a 300 ms read
// answered in minutes (GET /api/assistant/queue took 290340ms at 06:21:09 and 160158ms at 06:30:08).
//
// The window is a fraction of the FASTEST cadence that reads the route, so an answer is never older than a poll can
// notice: the page's own clocks are named in the comment beside each line. The coalescing above the window is what
// costs nothing when a poll arrives alone and is what turns 13 queued polls during a 54 s read into 13 waits.
//
// WHAT IS NOT HERE, deliberately: /api/state and /api/board already have their own caches with generation-based
// invalidation (lib/snapshot-cache.js); /api/stream is an attach, not a read; /api/build runs git.
const READ_CACHE_ROUTES = {
  // The approval feed: a wait the reader has 600 s to answer, asked for by the dock and by plugins. The shortest window
  // here because an approval that arrives is the one read a stale answer would hide.
  "/api/approvals": 250,
  // The job list, which the queue pane reads for its status chips (public/board/queue-detail.js loadQueueJobs, 5 s).
  "/api/jobs": 1000,
  // Every assistant's queue, decorated: the heaviest JSON the panel writes (2.7 MB measured on eight live runs), asked
  // for by the Queue tab on a 20 s clock and by the row attribution once (public/board/queue-row.js).
  "/api/assistant/queue": 1000,
  // The header badges and the popups that draw the same rows: CH_COUNT_MS 4000 and CH_POLL_MS 5000 in
  // public/clarify-history.js, and the console's ?cards=1 read on the same 4 s tick.
  "/api/clarify/history": 1000,
  // The collisions badge and popup: CO_COUNT_MS 4000 and CO_POLL_MS 5000 in public/collision-history.js.
  "/api/collisions/history": 1000,
  // The settings pane's banner (public/index.html, 5 s).
  "/api/assistant/element": 1000,
  // The deliverables list (DELIVER_POLL_MS 60000 in public/board/deliver-rows.js, and the seen/open writes beside it).
  "/api/deliverables": 1000,
  // A live reasoning card asks once a second (public/board/console-stream.js sweepThinkLids, 1200 ms); the store read is
  // a SQLite query in the worker host, and the console already cools down for 250 ms on its own.
  "/api/thinking": 500,
  // An open result burst, read on demand from the same store (public/board/console-stream.js).
  "/api/tool-results": 500,
  // ONE WORKTREE'S TODO LIST (queue row 1300). The board's snapshot used to carry all 4,960 items and their journals -
  // 1.7 MB of a 7.4 MB payload - and the row draws one line of it: the oldest open item and a count. The strip's
  // unfold is the only reader of the rest, so it asks here, once per expand, and a repeat expand inside the window
  // costs a stringify rather than a walk of the store. Safe to answer twice because every write to the store - the
  // reader's POST, the assistant's line, a worker's harvest - is a write on this process, and a non-GET clears every
  // entry above (`readCache.noteWrite()`), so a press can never be answered with the list from before it.
  "/api/todos": 1000,
};
const readCache = createReadCache({ routes: READ_CACHE_ROUTES, log: (line) => log(line) });

// A ROUTE THAT READS NO QUERY PARAMETER IS KEYED ON ITS PATH ALONE (queue row 1583).
// `/api/jobs` was removed from this set after queue row 1639 added `?lines=<n>` to page settled cards' console tails:
// stripping the query collided `?lines=` requests with default `/api/jobs` inside the 1s read-cache window.
const READ_CACHE_PATH_ONLY = new Set();
// Telemetry and non-mutating POSTs that do not alter any READ_CACHE_ROUTES response.
const READ_CACHE_EXEMPT_WRITES = new Set([
  CLIENT_LOG_PATH,
  "/api/visible",
  "/api/scan/visible",
  "/api/diagnostics/hold-probe",
  "/api/agents/preview",
  "/api/open-url",
  "/api/open-file",
  "/api/open-path",
  "/api/paths/open",
  "/api/deliverables/open",
]);

// THE EVENTS-PER-SECOND SERIES (lib/eps-ring.js, queue row 1227). `/api/state` stats used to be `rowEvents` and
// this process's `startedAt`, so the header's rate was an average since boot: a panel bounce erased the curve and two
// readings could not be compared. The ring takes one counter read a minute (an integer, never a scan), keeps a bounded
// hour of samples and writes them beside the other state, so a boot serves the history it recorded before it.
//
// It lives HERE, after both caches, because a new sample is a change to the state read: the invalidation below is what
// makes the next /api/state carry it. The ring's own onChange fires at boot too, and both caches are already declared
// by the time this runs - a ring created above them would call into their temporal dead zone.
const epsRing = createEpsRing({
  file: config.epsHistoryFile,
  readCount: () => store.stats.rowEvents,
  onChange: (payload) => {
    store.stats.eps = payload;
    // A SAMPLE IS A WRITE (queue row 1819): the header's series is drawn from the frame, so it lands at once rather
    // than at the next floor. Once a minute, so it is not the traffic the coalescer exists for.
    invalidateSnapshot({ why: "eps", flush: true });
  },
  log: (line) => log(line),
});
const epsHistory = epsRing.load();
// start() re-bases on this process's counter and publishes the payload, so the first /api/state read after a boot
// already carries the series (the history from before the restart included) and the gap the boot itself creates.
epsRing.start({ events: store.stats.rowEvents });
if (epsHistory.loaded || epsHistory.dropped) {
  log(`eps history: ${epsHistory.loaded} sample(s) kept from before the last restart, ${epsHistory.dropped} dropped as stale`);
}

// ONE PATH FOR A JOB CARD THAT MOVED, AND ITS SNAPSHOT WITH IT.
//
// The board snapshot carries the jobs pane (`snapshotBody` -> `jobs: jobs.list()`), so a job whose status moved
// without the cached board being dropped is a /api/state that contradicts /api/jobs: on job 2c104a9b (queue row 400)
// the jobs read answered `done` with an endedAt while the board read the SAME run as `running` with endedAt null, and
// the transcript head - which draws its turns from `state.jobs` - read "running 182m3s" over a body that already said
// the result was ready. Invalidation alone does not close that window, because /api/state answers the last built text
// while a rebuild runs behind it (`snapshotText`'s stale-while-revalidate) and a busy fleet bumps the generation
// during every build, so the pre-change text can be the only one ever served. A status change therefore drops the
// text as well as the generation, and the next /api/state read builds the board the jobs read already agreed with.
//
// EVERY emitter of a job frame comes through here: the store's own events below and the reconcile, spawn, answer and
// merge routes, so a new emitter cannot broadcast a change and leave the cached board behind. `jobStatusMoved` keeps
// the text drop to a genuine STATUS move - a `job` frame also carries stats, queue notes and approval opens/closes,
// and dropping the text for news the jobs pane does not draw would rebuild the board on every stat tick.
const jobStatusSeen = new Map(); // thread -> the status the board was built with
// Bounded: a thread id is never reused, so without a cap this keeps every thread the process ever saw. Evicting
// the oldest key is safe — a dropped key simply makes the next frame look like a first sighting, which still
// broadcasts (the map only suppresses a rebuild when the status did NOT move).
const JOB_STATUS_SEEN_MAX = 2000;
function rememberJobStatus(key, status) {
  const had = jobStatusSeen.has(key);
  if (had) jobStatusSeen.delete(key); // re-insert so Map order is least-recently-set first
  else if (jobStatusSeen.size >= JOB_STATUS_SEEN_MAX) {
    const oldest = jobStatusSeen.keys().next().value;
    if (oldest !== undefined) jobStatusSeen.delete(oldest);
  }
  jobStatusSeen.set(key, status);
}
function jobStatusMoved(job) {
  if (!job) return false;
  const key = String(job.thread || job.id || "");
  if (!key) return false;
  const status = String(job.status || "");
  const prev = jobStatusSeen.get(key);
  rememberJobStatus(key, status);
  return prev !== undefined && prev !== status;
}
function broadcastJobs(evt = null) {
  // A JOB STATUS MOVE IS A WRITE (queue row 1819): the jobs pane is drawn from the frame and the text below is
  // dropped, so the generation moves now - a frame that only carries stats is refused by `jobStatusMoved` above and
  // never reaches this function at all.
  invalidateSnapshot({ why: "jobs-status", flush: true });
  snapshotCache.dropText();
  // THE SAME PROMISE A SAVE OWES (queue rows 1358 and 1365): the text is gone, so the write commits the board as it is
  // now rather than leaving the next read to build it - and what it commits is the `jobs` pane it just moved, not a
  // build of the whole board. See commitSnapshotText below.
  armSnapshotCommit(["jobs"]);
  broadcast(evt || { type: "jobs", jobs: jobs.list() });
}
// A SAVE THE BOARD DRAWS needs the same text drop, for the same reason: `invalidateSnapshot()` alone leaves the last
// built text answerable for one read (snapshotText's stale-while-revalidate), so /api/state taken right after the save
// describes the value from before it. The initiative permission tier is one - the settings select opens on the level
// the snapshot carries - and a settings write that changes a drawn value belongs here rather than on a bare broadcast.
//
// `keys` NAMES THE PART OF THE FRAME THE WRITE MOVED (queue row 1365), and it is how the commit after it costs the
// delta instead of the board. A settings route that changed nothing but a `settings` field passes ["settings"]; a route
// that moved the projects with it (scan roots) passes nothing, and the commit is the whole build it always was. The
// parts a write can name are SNAPSHOT_PARTS below, so an unnamed key is a refusal that falls back to the build.
function dropBoardText(keys = null) {
  // A WRITE BUMPS NOW (queue row 1819), not at the next floor: this function's whole contract is that the read after
  // the save describes the board after the save.
  invalidateSnapshot({ why: "write", flush: true });
  // BOTH texts: /api/state answers the full snapshot once the boot pass is done and the BOARD frame while it is still
  // walking (routes/state.js), and each is memoised by its own cache. Dropping only one leaves the other free to answer
  // the value from before the save - the settings select during boot was exactly that read.
  snapshotCache.dropText();
  boardCache.dropText();
  armSnapshotCommit(keys);
}

// THE WRITE PATH COMMITS THE TEXT THE READ AFTER IT ANSWERS (queue row 1358).
//
// A drop is a promise to the reader: the /api/state taken after this change describes the board after it. That promise
// used to be kept by the READ, which had nothing to answer with and built the whole board on its own turn - 1032 ms
// measured on the live panel (GET /api/stats, snapshot.lastBuildMs), with every other request queued behind it. It was
// the one case row 1345 left open, because that row serves the last frame only while a rebuild is ALREADY in flight,
// and a drop ends the build in flight with it. So the write commits a text here instead: one build, for the generation
// the change left behind, paid by the request that made the change, and the read answers it.
//
// IT RUNS AT THE END OF THE WRITE'S TURN, NOT AT THE DROP. A route drops, then broadcasts (which invalidates again) and
// only then answers - routes/settings.js does exactly that. A commit made at the drop would be stamped with a
// generation the next broadcast has already left, so the read would answer it as the stale-while text and the refresh
// floor would build the same board a second time three seconds later. A microtask runs after the last synchronous
// statement of the turn and before any I/O callback is served, so it sees the final generation, and no read can be
// answered ahead of it.
//
// THE COST IS THE SAME BUILD, ON THE OTHER REQUEST. Nothing is saved in total work - what changes is who waits: the
// save the reader just pressed, whose latency is its own, instead of a poll that every tab and every worker shares.
// The compact board frame is NOT committed here: /api/board is a first paint, not a poll, and a save would then pay a
// second build to spare one read when a tab opens.
//
// WHAT IT REFUSES, each because that case already has an answer:
//   - a current text: the cache is already what the read must answer;
//   - a build in flight: it commits when it lands, and a second build would only duplicate it;
//   - the frame the last process left on disk: that frame is the boot's first paint, marked cached with its age, and a
//     change arriving before this process has built anything must not turn the boot into a synchronous board build.
//
// THE PART THE WRITE MOVED, INSTEAD OF THE BOARD (queue row 1365). Row 1358 measured what the commit above cost: the
// read after a save fell 329.2 to 40.8 ms, and the SAVE rose 5.9 to 525.1 ms because the whole board build moved onto
// its own turn - 452 ms of it the build. The panel is written to far more often than a read is paid once, so that is a
// tax paid many times over. A write knows which part of the frame it moved (`scope`), and the frame's text is
// assembled per top-level key (lib/frame-parts.js), so the commit splices that key's bytes into the text the drop took
// away and adopts it - the read after the save carries the change, and nothing is built. See spliceSnapshotText.
//
// ONE BUILD AT A TIME, AND EVERY WRITE THAT ARRIVES DURING IT WAITS FOR IT (queue row 1641). The fallback below used to
// be `snapshotCache.text()` - a WHOLE SYNCHRONOUS BUILD on the write's own turn - and a write that named no part took
// it every time: a scan applying the fleet emits hundreds of frames, `/api/settings/scan` and the scan-roots save name
// nothing, and each one paid 688-924 ms of the loop (the commit phase measured 715-956 ms on the live board, 2827 ms at
// its worst). Worse, the drop ARMS the next write's build too, so a burst of writes built the same board over and over
// and no build could land in between: `dropText` bumps the epoch, so a build already in flight refuses to commit, and
// the next write started another one. The promise row 1358 made is kept for the write that named its part (the splice,
// above, is synchronous and needs no build), and for a write that named nothing the answer is the row 1345 promise
// instead: a read never waits for a build, it answers the last frame this process built - marked cached, with its age -
// while ONE build finishes behind it and pushes its replacement to every attached tab.
function commitSnapshotText(scope = null) {
  if (snapshotCache.freshText() !== null) return;
  // THE WRITE'S OWN PART, BEFORE ANY BUILD IS CONSIDERED. It is also the one path that is safe while a build is in
  // flight: that build captured the epoch from before the drop and cannot commit over it, so a splice here is not
  // racing anything, and a read that follows is answered rather than left to build.
  if (scope && Array.isArray(scope) && scope.length && spliceSnapshotText(scope)) return;
  // A BUILD IS ALREADY RUNNING: this write's board is inside it, or the drop it made ended that build's ability to
  // commit - either way the coalescer runs exactly one more build after it, and a second one here would only duplicate
  // it. Never a synchronous build while an async one runs.
  if (snapshotBuildInFlight || snapshotCache.stats().textBuilding) {
    snapshotBuildDirty = true;
    return;
  }
  if (snapshotCache.cachedFrameText() !== null) return;
  void buildSnapshotText("commit");
}

// THE COALESCED BUILD (queue row 1641). One build for the whole board, shared by every write that arrives while it runs:
// a write sets `snapshotBuildDirty` and waits for this promise instead of starting another build. When the build lands
// and a change overtook it (a drop it could not commit across), it runs ONE more round, and the round count is capped
// so a store that writes from inside the assembly cannot make the panel build forever - the last round's text is
// answered and `freshText()` stays null, exactly as row 1423's retry rule does for the synchronous path.
//
// The build is the cache's own `textAsync`, so the dedupe, the epoch rule, the generation rule and the "newest wins"
// commit are all still the cache's: this function only decides HOW MANY builds a burst costs, never what one contains.
const SNAPSHOT_BUILD_ROUNDS = 3;
let snapshotBuildInFlight = null; // the promise of the build every write in this burst is waiting for
let snapshotBuildDirty = false; // a change arrived while that build ran
let snapshotBuildRounds = 0; // builds started by the coalescer, for /api/diagnostics
function buildSnapshotText(why = "write") {
  if (snapshotBuildInFlight) {
    // A caller that arrives mid-build does not queue a second one; it marks the change and shares the answer.
    snapshotBuildDirty = true;
    return snapshotBuildInFlight;
  }
  snapshotBuildRounds += 1;
  const run = (async () => {
    let rounds = 0;
    let text = null;
    do {
      snapshotBuildDirty = false;
      rounds += 1;
      const startedAt = process.hrtime.bigint();
      try {
        text = await snapshotCache.textAsync();
      } catch (err) {
        // A failed build is never a wrong read: the drop stays, the next write or read tries again, and the log says
        // which one failed.
        log(`snapshot build (${why}) failed: ${String((err && err.stack) || err)} - the next read answers the last frame`);
        return null;
      }
      const ms = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
      logger.debug(`snapshot build (${why}): round ${rounds} ${ms}ms ${snapshotBuildDirty ? "overtaken by a change" : "committed"}`);
    } while (snapshotBuildDirty && rounds < SNAPSHOT_BUILD_ROUNDS && snapshotCache.freshText() === null);
    return text;
  })();
  const tracked = run.then(
    (value) => {
      if (snapshotBuildInFlight === tracked) snapshotBuildInFlight = null;
      return value;
    },
    (err) => {
      if (snapshotBuildInFlight === tracked) snapshotBuildInFlight = null;
      throw err;
    },
  );
  snapshotBuildInFlight = tracked;
  return tracked;
}

// What the coalescer did, for /api/diagnostics and the harness: how many builds it started, and whether one is running.
function snapshotBuildStats() {
  return { rounds: snapshotBuildRounds, inFlight: Boolean(snapshotBuildInFlight), dirty: snapshotBuildDirty };
}

// WHICH PART OF EACH FRAME A WRITE MAY NAME, AND HOW THAT PART'S BYTES ARE MADE NOW (queue row 1365). A key is here
// only when this process can produce its value WITHOUT the board being assembled: that is the whole condition, and a
// key nobody can vouch for is not on this list, which is why a route that moves the projects names nothing.
//
// `frames` says which text carries the key: the full snapshot carries both, and the compact board frame carries
// `settings` and no `jobs` pane at all.
// WIDENED (queue row 1641): every PANE is now here too, not just the settings and the job cards. A pane is a top-level key
// whose value this process can produce on its own - the approvals feed, the panel's permission requests, the assistant's
// state, the tree list - so a write that moved one of them is a splice rather than a board build. THE BOARD FRAME carries
// only `settings` and `treeList`: it is the fast first paint and has no jobs, approvals, assistant or remoteWrites at all,
// and a key a frame cannot carry is a refusal (spliceFrameText), never a guess.
const SNAPSHOT_PARTS = {
  settings: { frames: ["snapshot", "board"], json: () => JSON.stringify(settingsOut()) },
  jobs: { frames: ["snapshot"], json: () => JSON.stringify(boardJobs(jobs.list())) },
  // The dock's queue and every approval a run is parked on, one list (lib/approval-feed.js): the same call snapshotBody
  // makes, so the spliced bytes are the bytes a build would have written.
  approvals: { frames: ["snapshot"], json: () => JSON.stringify(approvalFeed({ approvals, jobs })) },
  // The panel's own permission requests. A worker's push or the panel's merge parks one of these, and until this key
  // existed that park paid a whole board build for a pane nobody had to assemble.
  remoteWrites: { frames: ["snapshot"], json: () => JSON.stringify(remoteWrites.state()) },
  // The assistant's scratchpad, alerts, watches and thread id - a save from the float moves nothing else.
  assistant: { frames: ["snapshot"], json: () => JSON.stringify(assistant.state()) },
  // The cached tree list (lib/tree-cache.js). It rides both frames, so a write that only re-read the trees is a splice
  // for the full snapshot AND for the board frame.
  treeList: { frames: ["snapshot", "board"], json: () => JSON.stringify(treeListInfo()) },
};

// THE SAME TEXT WITH THE WRITE'S PART REPLACED. Answers false unless the splice really was adopted by that frame's
// cache: the caller then falls back to the build, so a refused splice costs exactly what the panel paid before this
// row existed. Every refusal is a case where there is no base to splice into - nothing dropped yet, the boot's frame
// from the last process, a frame that carries no such key - never a guess at the offsets.
function spliceFrameText(name, cache, parts, keys) {
  const base = cache.droppedText();
  if (base === null) return false;
  const entries = [];
  for (const key of keys) {
    const part = SNAPSHOT_PARTS[key];
    if (!part || !part.frames.includes(name)) return false;
    let json = null;
    try {
      json = part.json();
    } catch (err) {
      log(`snapshot part ${key}: could not be read after a change (${String((err && err.message) || err)}) - the whole board is built`);
      return false;
    }
    if (typeof json !== "string" || !json) return false;
    entries.push([key, json]);
  }
  const text = parts.withKeys(base, entries);
  if (text === null) return false;
  return cache.adoptPatched(text);
}

// Both frames a write's drop takes are offered the splice. The FULL snapshot is the one /api/state answers, so it is the
// one that decides whether the build can be skipped; the compact board is patched best-effort, because a tab that
// reloads right after a save reads /api/board first and would otherwise pay the assembly this row removes.
function spliceSnapshotText(keys) {
  const full = spliceFrameText("snapshot", snapshotCache, snapshotFrameParts, keys);
  spliceFrameText("board", boardCache, boardFrameParts, keys);
  return full;
}

let snapshotCommitArmed = false;
// The parts the writes in THIS turn named, and whether one of them could not name its own. A route drops, then
// broadcasts (which invalidates again) and only then answers, so a turn can arm this more than once: the keys are the
// union of every write in it, and one write that names nothing (a scan of the folders) makes the whole commit a build.
let snapshotCommitKeys = null;
let snapshotCommitWhole = false;
function armSnapshotCommit(keys = null) {
  if (Array.isArray(keys) && keys.length && !snapshotCommitWhole) {
    snapshotCommitKeys = snapshotCommitKeys || new Set();
    for (const key of keys) snapshotCommitKeys.add(String(key));
  } else {
    snapshotCommitWhole = true;
    snapshotCommitKeys = null;
  }
  if (snapshotCommitArmed) return;
  snapshotCommitArmed = true;
  queueMicrotask(() => {
    snapshotCommitArmed = false;
    const scope = snapshotCommitWhole || !snapshotCommitKeys ? null : [...snapshotCommitKeys];
    snapshotCommitWhole = false;
    snapshotCommitKeys = null;
    commitSnapshotText(scope);
  });
}
// What a job store event means for the board: a `jobs` frame is a whole-list change (a card added, removed or settled
// through the list), a `job` frame is decided by whether IT moved the status, and everything else (a console line, a
// title, a queued note) is an ordinary frame.
function broadcastJobEvent(evt) {
  if (evt?.type === "jobs" || (evt?.type === "job" && jobStatusMoved(evt.job))) return broadcastJobs(evt);
  return broadcast(evt);
}

// The snapshot as TEXT, memoised by the cache's generation: /api/state and the stream's full frame read this instead
// of stringifying the board themselves. A 3.6 MB `JSON.stringify` is 0.6-1.3s of this one event loop, and the object
// cache never spared it - every poll and every connect paid it again.
// A READER NEVER WAITS FOR THE BUILD. The current text is answered at once; when the board has moved, the LAST text
// is answered and a chunked rebuild runs behind it, so a poll (which the page makes every few seconds anyway) costs
// the same as a cache hit instead of 3.5s of construction plus 3.5s of stringify on the one event loop. The very first
// read of a process has nothing to answer with and still builds inline.
let snapshotRefreshTimer = null;
// A FLOOR ON HOW OFTEN THE BOARD IS REBUILT, and it is what keeps the panel answerable while a pass is running.
// Every row frame invalidates the snapshot, and a full pass over the fleet emits thousands of them (14,418 in the six
// minutes after a boot, measured 2026-11-25), so "refresh as soon as it is stale" became "rebuild forever": 48 builds
// of 458-2,004ms back to back, and every /api/state poll landed inside one - median 3,504ms, p90 7,071ms, measured from
// a reader on 7331 through a restart. Three seconds is the compromise the page can live with: the stream still pushes
// every write's frame the moment it happens, and this timer only decides how often the POLL's copy is rebuilt.
const SNAPSHOT_REFRESH_FLOOR_MS = 3000;
// ...and a longer one while a full pass is walking the fleet. That window is the one the reader actually feels: 40 deep
// scans land in the first minutes after a restart, and the page is being handed a board and treelist frame per scan the
// whole time, so the copy the POLL rebuilds is the least valuable work on the loop. Ten seconds there costs nothing a
// reader can see and leaves the loop to the scans; three seconds everywhere else keeps an idle board current.
const SNAPSHOT_REFRESH_FLOOR_PASS_MS = 10000;
let snapshotRefreshLastAt = 0;
function snapshotRefreshFloor() {
  return String(currentActivity() || "").startsWith("full scan") ? SNAPSHOT_REFRESH_FLOOR_PASS_MS : SNAPSHOT_REFRESH_FLOOR_MS;
}
function scheduleSnapshotRefresh(immediate = false) {
  if (snapshotRefreshTimer) return;
  // THE FLOOR IS MEASURED FROM THE FIRST READ, NOT FROM PROCESS START. `snapshotRefreshLastAt` is 0 until something
  // schedules a refresh, so `Date.now() - 0` is the age of the epoch and the wait collapsed to its 25 ms minimum: a
  // boot that served the frame from disk (queue row 1312) then took the loop for the fresh build 25 ms after the first
  // paint landed, which is the freeze this row removes, just moved. Stamping it here makes the first wait a full floor
  // like every later one (3 s idle, 10 s while a full scan holds the loop).
  if (!snapshotRefreshLastAt) snapshotRefreshLastAt = Date.now();
  const wait = immediate ? 25 : Math.max(25, snapshotRefreshFloor() - (Date.now() - snapshotRefreshLastAt));
  snapshotRefreshTimer = setTimeout(() => {
    snapshotRefreshTimer = null;
    // One build at a time: a build still in flight means the next tick would queue behind it, not shorten it - and the
    // coalescer already owns that one, so this tick re-arms instead of starting a duplicate (queue row 1641).
    if (snapshotCache.stats().textBuilding || snapshotBuildInFlight) return scheduleSnapshotRefresh();
    snapshotRefreshLastAt = Date.now();
    // Both frames are refreshed together: they share the invalidation, and the stream sends the board first. A build
    // that throws is LOGGED rather than swallowed: a silent catch leaves /api/state serving the last text forever, and
    // the board looks healthy while every poll is a lie.
    // A REFRESH THAT REPLACES A FRAME IS ALSO A PUSH (queue rows 1312 and 1345). A tab drawing that frame would
    // otherwise keep it until some unrelated write happened, on a panel that may be quiet for hours. The fresh text
    // goes to every attached tab the moment it commits, and only when no write has pushed a frame of this process's
    // own: a write's frame is built after this one started, and sending this one over it would walk a tab backwards.
    // The flag is read HERE, when the tick fires, because a read may have served the frame while the timer was armed.
    const replacing = snapshotCache.cachedFrameText() !== null || snapshotCache.frameServed();
    void buildSnapshotText("refresh")
      .then(() => {
        if (replacing) snapshotCache.clearFrameServed();
        if (!replacing || lastPushed !== null) return;
        const fresh = snapshotCache.freshText() || snapshotCache.lastText();
        if (fresh) broadcastFullText(fresh);
      })
      .catch((e) => log(`snapshot refresh failed: ${String((e && e.stack) || e)}`));
    void boardCache.textAsync().catch((e) => log(`board refresh failed: ${String((e && e.stack) || e)}`));
  }, wait);
  if (typeof snapshotRefreshTimer.unref === "function") snapshotRefreshTimer.unref();
}
function snapshotText() {
  noteSnapshotRead();
  const fresh = snapshotCache.freshText();
  if (fresh !== null) return fresh;
  // THE FRAME FROM THE LAST PROCESS IS NOT THIS READ'S ANSWER (queue row 1312). It carries per-boot facts beside the
  // board (`paths.migrated.thisBoot`, the sizes this boot measured, the version this process read), so answering the
  // read with it would restate the last process's boot as this one's. While it is the only full frame held, the read
  // answers the compact board this process built itself - the same shape /api/state gives during the boot pass - and
  // the full snapshot follows the first build. The paint path (leanSnapshotFrameFor) is where that frame is served.
  if (snapshotCache.cachedFrameText() !== null) {
    scheduleSnapshotRefresh();
    return boardText();
  }
  const last = snapshotCache.lastText();
  if (last !== null) {
    scheduleSnapshotRefresh();
    return last;
  }
  // A REBUILD ALREADY IN FLIGHT IS NOT WAITED FOR, AND NOT DUPLICATED (queue row 1345). The read has nothing to answer
  // - a drop took the text away - but a chunked build is already running behind it, so the last frame this process built
  // answers instead of a second build starting on the request's own turn. The frame carries its own build time and age at
  // the head of the JSON (public/board-scaffold.js frameMarkerOf draws it), and the build in flight pushes its replacement
  // to every attached tab.
  //
  // THE BUILD BELOW IS THE BOOT'S, NOT A WRITE'S (queue row 1358). A write that drops the text commits the board as it is
  // after the change on its own turn (commitSnapshotText), so the read that follows a save answers that committed text and
  // never reaches this line. What is left here is a process that has committed nothing yet - its first read - where the
  // only honest answer is a build.
  if (snapshotCache.stats().textBuilding) {
    const frame = snapshotCache.lastFrame();
    if (frame) {
      snapshotCache.noteFrameServed();
      return frame.text;
    }
  }
  return syncTiming.measure("snapshot serialization", () => snapshotCache.text());
}

// THE WRITE PATH'S ANSWER WHEN A TAB NEEDS A FULL FRAME: a push follows a change, and the text it sends must describe
// the state after it - serving it stale here would tell every tab that the change it just made is already in the
// state it holds. Since row 1277 this is not built for a delta-only push; `broadcastSnapshot` asks for it only when a
// classic tab, a deferred tab or the size rule needs the full frame.
function snapshotTextFresh() {
  return syncTiming.measure("snapshot serialization", () => snapshotCache.text());
}

// ---- THE POLL'S SEQUENCE, AND THE FRAME THAT CARRIES ONLY WHAT MOVED (queue row 1343) ---------------------------
//
// THE HOLE THIS CLOSES. The stream has answered a write with a delta since row 1277, but the read the PAGE makes on
// its own clock - `/api/state`, called by resync - answered the whole board: 4.45 MB built in 0.6-1.0 s, of which
// 59,021 of 4,550,325 bytes (1.3 percent) differed from the frame before it, and 846 ms of this process's only
// thread went on serialising it. A 59 KB delta serialises in about 0.1 ms. So the tick's cost was almost entirely
// bytes nobody needed, and the fix is not a second protocol: it is a sequence number, which is the one thing a delta
// needs and a poll did not have.
//
// The shapes are the ones already here: `seq` rides every frame this process serves (the stream's push, the stream's
// attach frame, the poll's answer), and a delta body is exactly what `snapshotDelta` writes, so the page's existing
// applySnapshotDelta draws it without a line of new code. What is new is the bookkeeping that makes the number mean
// something: lib/snapshot-delta.js createStateSequence keeps the version at which every unit of the frame last moved.
//
// THE NUMBERS ARE THIS PROCESS'S OWN (queue row 1354). A tab that names a sequence is claiming to hold the state that
// number was issued for, and the claim has to be refused when it is about a state this process never had - the panel
// restarts under an open page all day. So the counter starts at the boot's millisecond clock times 1000 rather than at
// zero: one change costs one number, a thousand numbers cost a millisecond, so no number this process issues can ever
// be reached by a process that booted before it, and `since` refuses everything below the floor it started at. Without
// that floor a restarted panel would answer a stale tab's number with a difference measured from a state that tab has
// never seen, which is a partial frame applied to a full board.
const STATE_SEQ_BASE = Date.now() * 1000;
const stateSequence = createStateSequence({ base: STATE_SEQ_BASE });

// WHAT /api/state ANSWERS (routes/state.js hands the parameters through). `since` is the sequence the reader says it
// holds; `full` is the reader asking for the frame by name, the way a stream tab asks for the delta by name.
//
// CORRECTNESS BEATS BYTES, in the order the row states it:
//   - a number this sequence cannot read exactly (never issued, from a later process, or behind a drop the tombstone
//     ring has forgotten) is answered with the FULL frame, never with a guess;
//   - a delta names every row and project the server no longer has, so the page can drop them (droppedRows,
//     droppedProjects, droppedJobs travel the same way `snapshotDelta` sends them);
//   - a full answer is stamped only when the cache holds the CURRENT generation's text, because that text is the
//     observed object's own serialization. A text from an older generation is still served (it is what the read has
//     always served, and the refresh behind it lands in seconds) and is stamped with NO sequence, so the client keeps
//     a number it knows rather than being handed one that would lie about what it holds.
function stateFrameText({ since = null, full = false } = {}) {
  noteSnapshotRead();
  const startedAt = process.hrtime.bigint();
  // THE LEAN ANSWER FIRST, and it is the only one that needs the snapshot OBJECT. A delta is a comparison of states,
  // so the state has to exist: `snapshot()` builds it when something invalidated the cache since the last build (the
  // same build the refresh behind a stale read would have paid a moment later), and answers from the cache when the
  // state has not moved. No full frame is built and no full frame is serialised on this path.
  if (!full && Number.isFinite(since)) {
    const snap = snapshot();
    const observedAt = process.hrtime.bigint();
    const seq = stateSequence.observe(snap);
    const observeMs = msSince(observedAt);
    const delta = stateSequence.since(since, snap);
    if (delta) {
      const body = JSON.stringify(delta);
      logger.debug(
        `state tick: seq ${seq} from ${since} delta ${(body.length / 1024).toFixed(1)}KB ` +
          `${delta.rows ? `${delta.rows.length} row(s) ` : ""}${delta.droppedRows ? `${delta.droppedRows.length} drop(s) ` : ""}` +
          `observe ${Math.round(observeMs)}ms total ${Math.round(msSince(startedAt))}ms`,
      );
      return body;
    }
  }
  // THE FULL ANSWER, on the path the read has always had: a text the cache already holds is served, and a cache with
  // no current text answers the stale-while-revalidate read it always answered. Nothing is built for this frame here.
  const fresh = snapshotCache.freshText();
  const text = fresh !== null ? fresh : snapshotText();
  // The exact stamp: the cache's text at the CURRENT generation was written from the object this sequence observes, so
  // the number is true. A text from an older generation is served as it always was and carries NO number - the client
  // keeps a sequence it knows rather than being handed one that would lie about what it holds.
  let stamped = text;
  if (fresh !== null) {
    const observedAt = process.hrtime.bigint();
    const seq = stateSequence.observe(snapshot());
    stamped = stampStateSeq(text, seq);
    logger.debug(
      `state tick: seq ${seq} from ${since === null ? "none" : since} full ${(stamped.length / 1024).toFixed(1)}KB ` +
        `observe ${Math.round(msSince(observedAt))}ms total ${Math.round(msSince(startedAt))}ms`,
    );
    return stamped;
  }
  logger.debug(
    `state tick: from ${since === null ? "none" : since} full ${(text.length / 1024).toFixed(1)}KB ` +
      `total ${Math.round(msSince(startedAt))}ms (unstamped: the held text is a frame from an older generation)`,
  );
  return stamped;
}

// THE BOARD FRAME. Projects, their rows, the settings the page draws them with, the tree list and the hosts - every
// per-row OVERLAY the page reads on a row (todos, collisions, initiatives, descriptions, the owner, the round), and
// none of the PANES (the job cards, approvals, assistant state, spawn block), which are the other half of the payload
// and none of which a row reads. So the stream sends this first (lib/http/transport.js) and the page can be clicked
// while the full snapshot is still being built.
function boardSnapshot() {
  // THE ROW OVERLAYS ARE APPLIED HERE, ONCE PER BOARD BUILD (queue row 1655). They used to be applied by a core pass on
  // the WRITE's own turn (`broadcastSnapshot`, clients.size === 0), because the first paint is built straight from the
  // store's rows and a board frame with no todo lines and no initiative chips is the defect that pass existed to stop.
  // The write turn no longer pays it: the frame that needs the decorators builds them itself, so a write with nobody
  // attached costs its own commit and nothing else, and a page that opens pays one decoration for its first paint.
  // The order is SNAPSHOT_CORE_STEPS' own, and the two overlays this function used to apply by name (the owner, the
  // turnover ref) are on that list - so the bytes are the ones the old path produced after its write-turn pass.
  let snap = {
    ...store.snapshot({ settings: settingsOut() }),
    treeList: treeListInfo(),
    hosts: { ...hosts.state(), projects: Object.fromEntries(registry.projects.map((p) => [p.name, hosts.view(p)])) },
    scanRoots: config.scanRoots || [],
  };
  for (const [, step] of SNAPSHOT_CORE_STEPS) snap = drainStep(step, snap) || snap;
  return snap;
}

function boardText() {
  noteSnapshotRead();
  const fresh = boardCache.freshText();
  if (fresh !== null) return fresh;
  const last = boardCache.lastText();
  if (last !== null) {
    scheduleSnapshotRefresh();
    return last;
  }
  // The same frame rule as the full read above (queue row 1345): a rebuild already in flight answers the read from the
  // last board this process built, marked with its age, rather than from a second build on the request's own turn.
  if (boardCache.stats().textBuilding) {
    const frame = boardCache.lastFrame();
    if (frame) {
      boardCache.noteFrameServed();
      return frame.text;
    }
  }
  return syncTiming.measure("board serialization", () => boardCache.text());
}

function boardTextFresh() {
  return syncTiming.measure("board serialization", () => boardCache.text());
}

// THE SAME BOARD, IN MANY TURNS (queue row 1819). `boardSnapshot` is one unbroken walk of the fifteen core steps and
// measured 333 ms p50 on the live board (445 ms p95), all of it on one turn - the hold the reader's sampler named "board
// construction" at 741 ms. This is the same walk with the loop handed back on the budget `snapshotBodyAsync` already
// uses (`createBuildYielder`, 12 ms between turns), step by step and in the same order, filling the same object in
// place: the rows are decorated by the same functions, so nothing downstream can tell which path built it - the bytes
// are the same bytes, which is what test/board-async-build.test.js holds together against `boardSnapshot`.
//
// The literal below is `boardSnapshot`'s own, deliberately NOT pulled out into a shared helper: test/board-decoration.
// test.js slices `boardSnapshot` out of this file and drives it with stubs, so a helper it had to reach would break that
// test's scope. The two literals are pinned together by the test named above rather than by one being defined in terms
// of the other.
async function boardBodyAsync() {
  const yieldTo = createBuildYielder();
  const startedAt = performance.now();
  let snap = {
    ...store.snapshot({ settings: settingsOut() }),
    treeList: treeListInfo(),
    hosts: { ...hosts.state(), projects: Object.fromEntries(registry.projects.map((p) => [p.name, hosts.view(p)])) },
    scanRoots: config.scanRoots || [],
  };
  for (const [name, step] of SNAPSHOT_CORE_STEPS) {
    const stepStartedAt = performance.now();
    snap = (await drainStepAsync(step, snap, yieldTo)) || snap;
    // WHICH STEP GREW, NAMED, on the same ledger the synchronous build writes: a phase total that names no step is a
    // number nobody can move (queue row 1692 made that point for the panes).
    syncTiming.note(`board step ${name}`, performance.now() - stepStartedAt);
    await yieldTo();
  }
  // The phase the synchronous path reports through `syncTiming.measure("board construction", ...)` in the cache's own
  // `build`: same name, so the two paths' totals land in one row of the ledger and the reading is comparable.
  syncTiming.note("board construction", performance.now() - startedAt);
  return snap;
}

// A full-snapshot push after a write: invalidate FIRST so the frame carries current state, then broadcast. Invalidation is idempotent (a generation bump), so `broadcast` doing it too
// is harmless. Every one of the full-snapshot push sites calls this instead of building inline.
//
// A PUSH IS NOT A FIRST LOAD. Every one of the ~25 write sites calls this, and until row 256 each of them built and
// stringified the whole board for every open tab: 4.29 MB measured on 185 projects, of which the project rows (1.95
// MB) and the job transcripts (2.03 MB) were identical to what the tab already had. Now the frame is a DELTA against
// the state the last push left every client in (lib/snapshot-delta.js): a `todo` edit sends its one row and nothing
// else. The shape is per client - a tab that did not ask for `?shape=delta` still receives the full frame, exactly
// as before - and a delta that would be bigger than the full frame falls back to it.
//
// `lastPushed` is what the last push left every client holding: the BASELINE the delta is measured against
// (lib/snapshot-delta.js snapshotBaseline), the last full frame's TEXT and that frame's byte count. The baseline is
// the comparison read out of that same state ONCE, at push time. Neither can be the snapshot object itself: its rows
// are the store's own row objects and `stats` is the store's own stats object, so an old snapshot has already changed
// by the next build (see the comment on `snapshotBaseline`). Keeping the baseline means the push never parses the
// previous frame's megabytes again - row 1273's B(1).
//
// THE TEXT IS NOT THE SHORT-CIRCUIT ANY MORE (row 1277). The push used to stringify the whole board on EVERY write
// just to compare it with the last frame, and `store.snapshot()` stamps a fresh `generatedAt` on every build, so on
// the live panel those two strings were never equal: the comparison never fired and every write paid the megabytes.
// "Did anything a tab draws change" is answered from OBJECTS now - the baseline plus the row-print ledger
// (`clientRowPrints`), which is the same comparison `snapshotDelta` makes - and a push whose delta is null sends
// nothing and builds no text. The text is built only when a tab needs a full frame: a classic tab, a tab whose full
// frame the boot pass deferred, an attach rebase (`streamSnapshotFrameFor`), or a delta that is not smaller than the
// full frame it would replace. `text` and `bytes` are the last full frame BUILT, which a delta-only push leaves as it
// was; the baseline is always the current state.
let lastPushed = null; // { text, bytes, baseline }

// A frame's sequence, cut into text that is already serialised - the same trick (and the same reason) as
// markCachedFrame in lib/snapshot-cache.js: a marker put through JSON.stringify would mean parsing and re-writing
// the megabytes this exists to avoid.
function stampStateSeq(text, seq) {
  if (typeof text !== "string" || text[0] !== "{") return text;
  return `{"seq":${seq},${text.slice(1)}`;
}

// WHAT THE CLIENTS ALREADY HOLD, per row, keyed "project::path" (lib/snapshot-delta.js's own key). A row reaches a
// tab by three routes - its own `row` frame, a drop, and a snapshot or delta frame - and every one of them records
// here what the tab was told. A push then skips a row whose print has not moved, so a board being scanned does not
// re-send the few hundred rows a scan has already delivered as `row` frames. It must never run AHEAD of the oldest
// tab: it advances on a push (which every tab receives) and on an attach only when that tab is the only one.
const clientRowPrints = new Map();
function rememberRowPrint(project, row) {
  if (!project || !row || !row.path) return;
  clientRowPrints.set(`${project}::${row.path}`, rowFingerprint(row));
}
function forgetRowPrint(project, rowPath) {
  if (!project || !rowPath) return;
  clientRowPrints.delete(`${project}::${rowPath}`);
}
function rebaseRowPrints(snapshotValue) {
  rebaseRowPrintsFrom(snapshotRowPrints(snapshotValue));
}
function rebaseRowPrintsFrom(prints) {
  // Wholesale, not merged: the frame this follows reached every tab, and a row the snapshot no longer has is a row no
  // tab should be told about again.
  clientRowPrints.clear();
  for (const [key, print] of prints) clientRowPrints.set(key, print);
}

const msSince = (startedAt) => Number(process.hrtime.bigint() - startedAt) / 1e6;

// WHY THE PUSH'S OWN STRINGIFY IS NOT CHUNKED (measured, not assumed). Queue row 1273 asked for the full frame to go
// through lib/json-chunks.js, on the premise that its serialization is one long turn. On a real 3.2 MB board
// (131 projects, 658 rows, 80 job cards) the built-in's stringify is 10-17ms, while stringifyInChunks at an 8ms budget
// writes the same bytes in 316-665ms - it stringifies every LEAF through JSON.stringify and awaits between them, so it
// costs roughly twenty times the CPU of the one call it replaces. Chunking a 15ms turn that way would have made every
// write spend ~0.4s of loop time instead of 15ms, so the push keeps the built-in's single call. Since queue row 1352
// nothing on the frame path needs it at all: the text is assembled from per-project blobs (lib/frame-parts.js), so no
// single stringify is bigger than one project - 906 KB at the largest, 4 ms on this board - and the assembly itself is
// one concat (5 ms for 6.0 MB). The chunked writer is still exported and still used by tools that measure it; the panel
// no longer calls it.
function broadcastSnapshot() {
  // Invalidate and DROP both memoised texts BEFORE building: this frame follows a write, and snapshot() must
  // reflect it. The drop is load-bearing for the pollers: the stale-while path answered the pre-write value to the
  // first /api/state read after the press (the worktree owner read Assistant #1 while the store held #2 and the
  // route answered #2). A write that changes a drawn value belongs here, not on a bare broadcast.
  dropBoardText();
  // NO TAB ATTACHED: THE WRITE PAYS ITS OWN COMMIT AND NOTHING ELSE (queue rows 1641 and 1655).
  //
  // The object used to be built on every write whether anyone was listening or not, and that was load-bearing: the
  // decorators (todos, collisions, initiatives, descriptions, the live agents) write onto the store's OWN row objects,
  // and the BOARD frame - the fast first paint, built from those same rows - is where the page first reads them.
  // Skipping the build here left a board frame with no todo lines and no initiative chips until the full snapshot
  // landed behind it (measured by test/initiatives-route.test.js, which reads a board answer on purpose).
  //
  // What that defence did not need is the pass itself on THIS turn. The drop above has already ended the answerable
  // text and armed the write's commit, and the frame that draws the rows is now decorated where it is built
  // (`boardSnapshot` runs the core steps once per board build), so a write with nobody attached spends no core pass at
  // all: what remains is the coalesced commit every write already shares. Measured on the landing's arm, that pass was
  // 547 ms p50 of the write's turn.
  if (!clients.size) return;
  const buildStartedAt = process.hrtime.bigint();
  const snap = snapshot();
  const buildMs = msSince(buildStartedAt);
  // THE BASELINE FIRST, from the same object the text is written from: the baseline compares against the row prints,
  // and the ledger hands the same prints to the next push, so the rows are fingerprinted once instead of twice. This
  // pass is not new work - it is the pass rebaseRowPrints() used to run at the end of every push - and it replaces
  // the parse of the previous frame that used to happen here.
  const baselineStartedAt = process.hrtime.bigint();
  const rowPrints = snapshotRowPrints(snap);
  const baseline = snapshotBaseline(snap, { rowPrints });
  const baselineMs = msSince(baselineStartedAt);
  // THE PARSE THAT IS NOT HERE ANY MORE. This read `JSON.parse(lastPushedText)` - the whole previous frame, on the
  // one event loop, on every write. `lastPushed.baseline` is that comparison, taken once when the frame was sent.
  const deltaStartedAt = process.hrtime.bigint();
  const delta = snapshotDelta(lastPushed ? lastPushed.baseline : null, snap, { printOf: clientRowPrints, rowPrints });
  // THE SEQUENCE THIS PUSH LEAVES EVERY TAB IN (queue row 1343). Every frame the panel serves is numbered, so a tab
  // that holds this state names it on its next poll: without a number on the push, the poll would have to guess what
  // the tab already has, which is the whole reason the poll was still sending the frame.
  //
  // THE PRINTS THIS PUSH ALREADY MEASURED GO WITH IT (queue row 1822). `observe` numbered the state by serialising
  // every row a second time - 6.2 MB of identical strings on the live board, on the write path, on every write - so the
  // push hands it the ledger it just built, and the baseline's own prints for the panes, the project fields and the job
  // cards. Same state, same module's fingerprint, three fewer passes: what goes away is the duplicate, not a
  // measurement.
  const pushSeq = stateSequence.observe(snap, { rowPrints, baseline });
  if (delta) delta.seq = pushSeq;
  const deltaMs = msSince(deltaStartedAt);
  // THE DECISION PATH (row 1277), timed like the stringify it replaces the need for. It answers two questions from
  // OBJECTS only - the baseline and the row-print ledger - and never from the frame's text: is there anything to say
  // at all, and can what has to be said travel as the delta.
  const decideStartedAt = process.hrtime.bigint();
  const leanFrame = delta ? `event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", delta: true, data: delta })}\n\n` : null;
  // The tabs that cannot take the lean frame as it stands: a classic reader, and one whose full frame the boot pass
  // deferred. A `wagNeedsFull` tab is the one thing a null delta cannot serve, because it has never held a baseline.
  let fullFrameTab = false;
  let deferredTab = false;
  for (const res of clients) {
    if (res.wagNeedsFull) deferredTab = true;
    if (res.wagShape !== "delta" || res.wagNeedsFull) fullFrameTab = true;
  }
  // A delta is only worth sending when it is smaller than the frame it replaces (an old baseline can make it larger).
  // The last full frame this process measured is the reference; when the delta is not smaller than it, the text is
  // built below and the exact comparison decides, as it always did. `bytes` is 0 until a full frame has been built.
  const heldBytes = lastPushed && Number.isFinite(lastPushed.bytes) ? lastPushed.bytes : 0;
  let useDelta = Boolean(leanFrame) && heldBytes > 0 && leanFrame.length < heldBytes;
  let text = null;
  let stringifyMs = 0;
  // What each tab actually received, counted in the write loop: the one-word verdict below cannot describe a mixed
  // set (a classic tab takes the full frame while the lean tab beside it takes the delta).
  let fullTabs = 0;
  let deltaTabs = 0;
  const logPush = () => {
    const frameBytes = text ? text.length : heldBytes;
    // THE COST OF A PUSH, NAMED. Debug rather than info: this runs on every write site, and the panel's log is the
    // reader's. `parse` stays in the line on purpose - it is 0 now, and a line that stopped naming it would leave the
    // next reader guessing whether the parse came back. `decide` is the new path's own line (row 1277): the delta
    // build's client scan and the short-circuit rule, with `stringify 0ms` and `text skipped` on the writes that no
    // longer build the megabytes at all. The full/delta counts are what the tabs were actually handed.
    logger.debug(
      `push: build ${Math.round(buildMs)}ms baseline ${Math.round(baselineMs)}ms decide ${Math.round(decideMs)}ms stringify ${Math.round(stringifyMs)}ms parse 0ms delta ${Math.round(deltaMs)}ms ` +
        `${(frameBytes / 1048576).toFixed(2)}MB ${fullTabs} full / ${deltaTabs} delta to ${clients.size} tab(s) text ${text ? "built" : "skipped"}`,
    );
  };
  const decideMs = msSince(decideStartedAt);
  // NOTHING A TAB DRAWS CHANGED. The delta answered null, so every pane, project field, row and job card the ledger
  // says the tabs hold is what this snapshot says: there is nothing to say, and saying it would cost a megabyte. (A
  // write that changed nothing the board draws is common - a save of the same settings, a sweep that found no change,
  // and every write whose fresh `generatedAt` used to defeat the text comparison on the live panel.) The baseline is
  // refreshed anyway: a later delta must be measured against the state the clients hold now.
  if (!delta && !deferredTab) {
    lastPushed = { text: lastPushed ? lastPushed.text : null, bytes: heldBytes, baseline };
    logPush();
    return;
  }
  // THE TEXT, BUILT ONLY WHEN A TAB NEEDS A FULL FRAME. A classic tab needs it, a deferred tab needs it, and a delta
  // that was not proven smaller than the last full frame needs the exact comparison. Otherwise the push is the lean
  // frame alone: the multi-megabyte stringify never runs for a delta the tab can apply by itself. (It is still the
  // built-in's single JSON.stringify - see the note above the function.)
  if (fullFrameTab || !useDelta) {
    const stringifyStartedAt = process.hrtime.bigint();
    // THE LEDGER THIS PUSH BUILT IS THE FRAME'S INVALIDATION KEY (queue row 1822): the builder is handed the prints the
    // push already measured instead of serialising the board a third time to learn the same thing.
    text = withFramePrints(rowPrints, snapshotTextFresh);
    stringifyMs = msSince(stringifyStartedAt);
    if (leanFrame) useDelta = leanFrame.length < text.length;
  }
  let fullFrame = null;
  for (const res of clients) {
    if (useDelta && res.wagShape === "delta" && !res.wagNeedsFull) {
      deltaTabs += 1;
      writeClientFrame(res, leanFrame, { clients, metrics: streamMetrics });
      continue;
    }
    // A null delta means every tab that is not waiting for its first full frame already holds this state; the frame
    // below belongs to the deferred one only.
    if (!delta && !res.wagNeedsFull) continue;
    fullTabs += 1;
    if (!fullFrame) fullFrame = `event: snapshot\ndata: ${stampStateSeq(text, pushSeq)}\n\n`;
    res.wagNeedsFull = false;
    writeClientFrame(res, fullFrame, { clients, metrics: streamMetrics });
  }
  lastPushed = { text: text || (lastPushed ? lastPushed.text : null), bytes: text ? text.length : heldBytes, baseline };
  rebaseRowPrintsFrom(rowPrints);
  logPush();
}

// The lean reader's second frame: the board text it just received is the state it holds, so the frame is the
// difference between that and the snapshot now. Built here because this file owns the snapshot; lib/http/transport.js
// only writes what it is handed.
//
// `board` is that state PARSED, and the transport hands it when the composition root has it (the board cache keeps the
// parsed twin of the text it built). An attach therefore no longer parses a megabyte of its own frame; the parse
// below is the fallback for a caller holding only the bytes.
function streamSnapshotFrameFor({ boardBody, board: parsedBoard = null }) {
  let board = parsedBoard;
  if (!board) {
    try {
      board = JSON.parse(boardBody);
    } catch {
      board = null; // an unreadable board frame means "nothing applied" - the delta below then carries everything
    }
  }
  const snap = snapshot();
  const delta = snapshotDelta(board, snap) || { delta: true, generatedAt: snap.generatedAt };
  // The sequence this attach frame leaves the new tab in (queue row 1343): its first poll names it, so the first
  // tick after a page load is already a delta instead of the frame it just received.
  delta.seq = stateSequence.observe(snap);
  const frame = `event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", delta: true, data: delta })}\n\n`;
  noteAttachedFrame(snap);
  return frame;
}

// WHAT EVERY ATTACH FRAME OWES THE PUSH PATH, whatever shape the frame took (queue row 1354). The baseline the NEXT
// push is measured against is the state this frame leaves the client in, kept as the text a full frame would have
// sent. It costs the same stringify a classic attach has always paid (this tab's own bytes are already on the socket
// by now), and it is what keeps the first write after an attach from being answered with "everything changed since
// the last push, which was hours ago". The byte count rides with it: the next push's `useDelta` rule compares its
// delta against the last full frame it has measured (row 1277). The tab that just attached holds this state; when it
// is the only tab, the ledger can follow it - which is what keeps the first write after an attach to the one row it
// touched. With another tab open the ledger stays where the last push left it, because a delta must never run ahead
// of the tab that is behind.
function noteAttachedFrame(snap) {
  const rowPrints = clients.size <= 1 ? snapshotRowPrints(snap) : null;
  const baseline = snapshotBaseline(snap, { rowPrints });
  // The same hand-off the push makes (queue row 1822): the prints this attach just measured key the frame it builds.
  const attachedText = withFramePrints(rowPrints, snapshotTextFresh);
  lastPushed = { text: attachedText, bytes: attachedText.length, baseline };
  if (rowPrints) rebaseRowPrintsFrom(rowPrints);
}

// THE FRAME A RETURNING TAB NEEDS FIRST (queue row 1354). A tab that names the state it holds is holding a complete
// frame - its board is drawn and its panes are filled - so the difference from that state IS its first paint, and the
// board frame is not sent in front of it. `null` means this process cannot name the state the tab named: a number from
// before a restart (below this process's floor, see STATE_SEQ_BASE), one it never issued, or one behind a drop the
// tombstone ring has forgotten. lib/http/transport.js then answers with the board frame, which is what a page that
// has never drawn a board needs and what a stale tab gets instead of a difference measured from a state it does not
// hold.
//
// THE OBSERVE COMES FIRST, and it is load bearing: `since` compares against the versions left by the last observe, so
// asking it about a snapshot it has not seen would leave out every unit that moved between the two.
function streamResumeFrameFor(seq) {
  // Nothing is answered from a difference until this process has finished its own first pass: the state such a frame
  // needs is the build the boot is still walking, and the board frame (served from the cache) paints a returning tab
  // in the meantime, with the boot's own broadcast landing behind it as that tab's full frame.
  if (!(bootPassFinishedAt > 0)) return null;
  const snap = snapshot();
  const observedAt = process.hrtime.bigint();
  stateSequence.observe(snap);
  const delta = stateSequence.since(seq, snap);
  if (!delta) return null;
  const frame = `event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", delta: true, data: delta })}\n\n`;
  noteAttachedFrame(snap);
  logger.debug(
    `stream: resume at seq ${seq} - difference to ${delta.seq} observed in ${Math.round(msSince(observedAt))}ms, ` +
      `${(frame.length / 1024).toFixed(1)}KB`,
  );
  return frame;
}

// The moment the last cached row is read. One frame, once per process: the header chip is the page's own statement that
// the list it is drawing came from the file, and this is what clears it without waiting for the next periodic snapshot.
// Every row before the last one is a `row` frame the page already handles - no count is pushed per row.
let cachedRowsCleared = false;
function noteCachedRowsRead() {
  if (cachedRowsCleared || !treeCache.count) return;
  for (const row of store.rows.values()) if (row.cached) return;
  cachedRowsCleared = true;
  broadcastTreeList({ allRead: true });
}

// ONE ALREADY-BUILT TEXT TO EVERY ATTACHED TAB, as a full frame (queue row 1312). A delta-shaped tab applies a full
// frame too, so this is the frame shape every reader already handles. Its only two callers are the boot's own moments:
// the first paint written from the file, and the push that replaces it when the fresh build commits. Never a write's
// frame: that is broadcastSnapshot's job, with its delta and its row ledger, and a write's frame must describe the state
// AFTER the write.
function broadcastFullText(text) {
  if (!text) return false;
  const frame = `event: snapshot\ndata: ${text}\n\n`;
  for (const res of clients) {
    res.wagNeedsFull = false;
    writeClientFrame(res, frame, { clients, metrics: streamMetrics });
  }
  // THIS PROCESS HAS PUSHED NOTHING WITH A BASELINE YET, and that is the truth: the text came from the last process, so
  // no baseline for it was ever computed here. Leaving the ledger empty makes the next write's delta a full one, which
  // costs bytes and lies about nothing; the opposite choice would tell a tab that nothing moved.
  lastPushed = null;
  return true;
}

// WHAT THE BOOT PUTS ON THE WIRE BEFORE IT HAS BUILT ANYTHING. With the frame from the last process every attached tab
// is handed that frame, the background refresh is scheduled behind it, and nothing is assembled. Without one this is
// the ordinary broadcastSnapshot, which is what every boot did before queue row 1312.
function bootSnapshotPush() {
  const cachedFrame = snapshotCache.cachedFrameText();
  if (!cachedFrame) return broadcastSnapshot();
  if (clients.size) broadcastFullText(cachedFrame);
  // The fresh assembly, behind the first paint: the same floor every other refresh uses (3 s idle, 10 s while a full
  // scan holds the loop), so a reader that has just been handed the frame is not frozen by the build that replaces it.
  scheduleSnapshotRefresh();
  return true;
}

// THE FRAME FROM DISK IS A PAINT, NOT THIS BOOT'S READ (queue row 1312). It answers the stream attach and the boot's
// own push to attached tabs, which is the path a page draws from. It does not answer `/api/state`: that read carries
// per-boot facts beside the board - `paths.migrated.thisBoot`, the sizes measured on this boot, the version this
// process read - and a frame built by the last process would restate them as this boot's. The row's own rule is that a
// stale frame drawn as live is the failure it must not ship, so the read keeps its existing contract (the compact board
// during the boot pass, then the full snapshot) and only the paint is served from disk.
function leanSnapshotFrameFor(args) {
  const cachedFrame = snapshotCache.cachedFrameText();
  if (cachedFrame !== null) {
    lastPushed = null;
    return `event: snapshot\ndata: ${cachedFrame}\n\n`;
  }
  return streamSnapshotFrameFor(args);
}

// IS THE PAINT READY, AS OPPOSED TO THE READ? A stream attach may be answered from the frame on disk (that is the whole
// point of queue row 1312), so it is ready while that frame is held - the deferral that exists for the boot pass would
// otherwise make a page that attaches during a 52 s boot wait for the first build to finish at the pass's end. The
// state READ keeps the boot pass's answer (routes/state.js), because it carries per-boot facts.
function paintReady() {
  return bootPassFinishedAt > 0 || snapshotCache.cachedFrameText() !== null;
}

// The stream's full frame for a classic tab: the frame from disk while it is held, the read's own answer after it.
function streamSnapshotText() {
  const cachedFrame = snapshotCache.cachedFrameText();
  return cachedFrame !== null ? cachedFrame : snapshotText();
}

// What /api/state and the `treelist` frame say about the list this panel is serving. `cached` is true while any row is
// still a placeholder from state/tree-cache.json: the page says so and holds its rows' order through the scan that
// replaces them. `completedAt` is the moment a pass enumerated every project's tree list in this process - the gate the
// page puts in front of the unattached list, so a card never falls there because a scan was slow.
function treeListInfo() {
  let cachedTrees = 0;
  for (const row of store.rows.values()) if (row.cached) cachedTrees += 1;
  return {
    cached: cachedTrees > 0,
    cachedTrees,
    count: store.rows.size,
    at: treeCache.at,
    maxAgeSeconds: Math.round(treeCache.maxAgeMs / 1000),
    completedAt: (scheduler && scheduler.lastScanCompleteAt) || null,
  };
}

// The tree list's own frame. A completed pass is the only thing that changes `completedAt`, and the page must not learn
// it from a full snapshot rebuild (that is the megabytes this panel spends its time trying not to send): the flag, the
// cached count and the moment ride a small event, and the rows they describe arrive as their own `row` events.
function broadcastTreeList(info = {}) {
  broadcast({ type: "treelist", treeList: treeListInfo(), completed: info });
}

// THE LIST `/api/jobs` CARRIES (queue row 1583). The store is seeded at boot from the last successful scan
// (lib/tree-cache.js), so a manager or an assistant waking on the jobs read gets the board's rows from that one read
// instead of a second request for the whole snapshot - each row marked `cached` while it is still the placeholder, and
// replaced in place by the scan that reads it (same project + path, so the same store key: one row, never two). The
// rows are the compact shape (lib/tree-cache.js `treeRowsOf`), never the store's wide ones: a reader placing a card
// needs the identity, the name, the branch, the head, the verdict and the flag, and nothing here reads a diffstat.
// The clocks are this file's (`treeCache.at` is when that list was last written, `lastScanCompleteAt` the pass that
// enumerated every project), so the two reads agree about them.
function treeListForJobs() {
  return treeListForRead(store, {
    at: treeCache.at,
    completedAt: (scheduler && scheduler.lastScanCompleteAt) || null,
    maxAgeSeconds: Math.round(treeCache.maxAgeMs / 1000),
  });
}

// THE PROVIDER'S OWN PACE, FOR THE HEADER (queue row 1286). The page holds the jobs; the pool is computed HERE, once,
// from the store's own live records and rides the frames the page already receives - so there is no second request,
// no new route and no latency arithmetic in the page that could drift from lib/turn-latency.js. `runningJobs()` is the
// store's answer to "which runs are going", the same list the cards are drawn from, so the header figure and the cards
// cannot disagree. A throw here must never take a frame down with it: the header keeps its last figure and the panel
// says what happened in its log.
function turnLatencyPoolNow() {
  try {
    return poolTurnLatency(jobs.runningJobs());
  } catch (err) {
    log(`turn pool: ${String((err && err.message) || err)}`);
    return null;
  }
}

function broadcast(evt) {
  // Precise invalidation: a non-snapshot broadcast is a state change (rows, drops, jobs,
  // settings, hosts, approvals, todos, locks, restarts). Heartbeats write their frame directly
  // (see the heartbeat interval), and a full-snapshot push invalidates in broadcastSnapshot
  // before it builds, so it must not bump the generation again here. `invalidateSnapshot`
  // is read through the optional global so source-extraction tests (broadcast-idle.test.js)
  // can run this body with a minimal scope; in the running panel the function exists.
  // A FRAME IS A MARK, NOT A BUMP (queue row 1819): the coalescer turns the burst into one generation bump per floor
  // interval, so a scan's thousand row frames cost one rebuild instead of a thousand misses. `why` is the frame's own
  // type, which is what /api/diagnostics reports as `invalidator.bySource`.
  if (evt && evt.type !== "snapshot" && typeof invalidateSnapshot === "function") invalidateSnapshot({ why: evt.type });
  // What the tabs are told about a row, recorded where it is told: a later push can then skip a row the scan has
  // already delivered (the `printOf` ledger, see broadcastSnapshot). Read through the optional global for the same
  // reason `invalidateSnapshot` above is: broadcast-idle.test.js runs this body with a minimal scope.
  if (evt && evt.type === "row" && typeof rememberRowPrint === "function") rememberRowPrint(evt.project, evt.row);
  else if (evt && evt.type === "drop" && typeof forgetRowPrint === "function") forgetRowPrint(evt.project, evt.path);
  // No subscriber can use the frame when the board is closed. In particular, a whole-board
  // snapshot may be megabytes, so do not stringify it on every event with nobody listening.
  for (const res of clients) {
    if (res && (res.destroyed || res.writableEnded)) clients.delete(res);
  }
  if (!clients.size) return;
  // A JOB OR JOBS FRAME CARRIES THE PROVIDER PACE BESIDE ITS CARDS (queue row 1286): the header's turn figure then
  // moves on the same frames the cards do - a gap closing, a run settling, a `jobs` list replacing the board - and the
  // page's own one-second clock repaints from it. A frame already carrying a pool is sent as it is.
  if (evt && (evt.type === "job" || evt.type === "jobs") && !evt.turnLatencyPool) {
    evt = { ...evt, turnLatencyPool: turnLatencyPoolNow() };
  }
  const frame = syncTiming.measure("SSE event serialization", () => `event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
  for (const res of clients) writeClientFrame(res, frame, { clients, metrics: streamMetrics });
}

// One part of a job event's handling must not be able to take the rest down with it. `broadcast` writes to every
// open SSE client, `adoptFromJob` reads the project registry and the assistant observer runs the finished turn's
// actions — three unrelated jobs on one line, and a throw from any of them would land inside the job store's own
// emit. Say which part failed and carry on.
function guard(what, fn) {
  try {
    return fn();
  } catch (err) {
    log(`${what} failed: ${String((err && err.message) || err)}`);
    return null;
  }
}

// Every row that leaves the panel carries its owner and the round's name for it, on BOTH paths a row travels.
// `withAssistantOwners` and `withRoundNames` overlay the rows a snapshot carries, and a `row` frame REPLACES the
// page's row object wholesale (public/core/sse.js queueRow -> placeRow): a tree whose first scan reaches the page
// before any snapshot has seen it would draw the bare fallback name: the chart cell without its "(Manager 1)", the
// bullet without its manager label, the title as the directory, until the next snapshot, and a board nobody polls
// never gets one. Observed as a 2-of-4 flake in tools/verify-chart-columns.mjs.
store.onEvent((evt) => {
  // A scan's row/project/drop changes the board even when no SSE client is attached: /api/state
  // is polled with no stream open. Invalidate unconditionally, before the clients guard, so the
  // cached snapshot can never be served stale on a plain HTTP poll. The optional global keeps
  // the source-extraction test (broadcast-idle.test.js) able to run this handler with a minimal
  // scope. The broadcast below carries the frame to whoever IS attached.
  // A store emit is a MARK on the coalescer (queue row 1819), not a generation bump: the emit still invalidates
  // unconditionally - the cached snapshot can never be served stale on a plain HTTP poll - but the bump that makes a
  // read rebuild happens at most once per floor interval. The optional global keeps the source-extraction test
  // (broadcast-idle.test.js) able to run this handler with a minimal scope. The broadcast below carries the frame to
  // whoever IS attached.
  if (typeof invalidateSnapshot === "function") invalidateSnapshot({ why: `store:${evt?.type || "event"}` });
  if (!clients.size) return;
  // During the boot pass (`bootPassFinishedAt` is 0 until its finally) only ROW frames are withheld: a boot boards
  // ~400 trees and each row was its own frame, so a page open through a restart drew the board four hundred times
  // (placeRow over a 30k-node page) while the loop paused inside the pass. Everything else (job, jobline, assistant,
  // approval, settings, …) flows; the 2026-11-30 trace showed the page idle 89 % of a 37 s boot waiting on a silence
  // that was only meant to stop the redraw storm. The early snapshot after the first boot project with rows and the
  // final one in the finally give the page the board. A plain /api/state poll during the boot reads fresh rows; the
  // withheld count stays in /api/diagnostics. Guarded like the globals above: the extraction test evals this body
  // with a minimal scope.
  if (typeof bootPassFinishedAt === "number" && bootPassFinishedAt === 0 && evt?.type === "row") {
    if (typeof streamMetrics === "object" && streamMetrics) streamMetrics.bootSuppressed = (streamMetrics.bootSuppressed || 0) + 1;
    return;
  }
  if (evt?.type === "row") broadcast({ ...evt, row: rowExtras(evt.project, evt.row) });
  else broadcast(evt);
});

// A `-w` agent's worktree exists a few seconds after spawn; adopt it into the board right then so the
// card can be opened under a row instead of waiting for a discovery pass.
const adoptedTrees = new Set();
function adoptFromJob(evt) {
  if (evt?.type !== "job") return;
  const j = evt.job;
  // Every card with a directory gets the tree question asked (cheap when everything is filed: a list and a lookup,
  // no git). This is the half that catches a card whose tree was CUT but whose row never arrived.
  if (j && (j.cwd || j.worktreePath)) scheduleJobTreeReconcile();
  if (!j || !j.worktreePath || adoptedTrees.has(j.worktreePath)) return;
  adoptedTrees.add(j.worktreePath);
  // The tree is created by THIS panel now, so the job knows its project directly — the worktree
  // path alone would not match any project row and the card would sit "unattached" until the next
  // discovery pass.
  const project = registry.projects.find((p) => normPathKey(p.path) === normPathKey(j.projectPath || j.cwd));
  if (!project) return;
  void scheduler.adoptWorktree(project.name, j.worktreePath).catch(() => {});
}

// ---- a run's tree, and the row its card belongs on ---------------------------------------------------------------
//
// Two questions, answered from git's own registry rather than from the scan's luck:
//
//   1. a job whose tree has no ROW must not fall to the unattached list — `git worktree list` is asked, the tree is
//      adopted (the same `scheduler.adoptWorktree` a spawn uses), and the card is filed on it. A tree cut out of
//      band, or one cut while its project sat on the old tier, then shows up on the board with its card attached
//      and no manual step;
//   2. a card whose recorded owner is only the CHECKOUT CONTAINING its run must be moved onto the tree the run is
//      in (lib/job-trees.js `filedOwnerPath`). That is the state the attach fallback left job 24695761 in.
//
// A miss is retried on a clock, not on every event: a job whose tree git does not list (a deleted tree, a scratch
// folder) would otherwise spawn `git worktree list` on every line of its console.
const jobTreeMisses = new Map(); // tree key -> ms of the last failed resolve
// Bounded: a tree whose resolve keeps failing is retried on a clock, and a key for a tree that later disappears
// would otherwise live here forever. The oldest key is evicted; a dropped miss just means one extra retry.
const JOB_TREE_MISSES_MAX = 2000;
function noteJobTreeMiss(key) {
  if (jobTreeMisses.has(key)) jobTreeMisses.delete(key);
  else if (jobTreeMisses.size >= JOB_TREE_MISSES_MAX) {
    const oldest = jobTreeMisses.keys().next().value;
    if (oldest !== undefined) jobTreeMisses.delete(oldest);
  }
  jobTreeMisses.set(key, Date.now());
}
let jobTreeReconciling = null;
let jobTreeReconcileDue = null;
let jobTreeReconcileTimer = null;
function scheduleJobTreeReconcile() {
  if (jobTreeReconcileDue) return;
  jobTreeReconcileDue = setTimeout(() => {
    jobTreeReconcileDue = null;
    void reconcileJobTrees();
  }, 1200);
  jobTreeReconcileDue.unref?.();
}
async function reconcileJobTrees({ force = false } = {}) {
  if (jobTreeReconciling) return jobTreeReconciling;
  jobTreeReconciling = (async () => {
    // Build normalized path -> row lookup once per sweep instead of O(|jobs| * |rows|).
    const rowsByNormPath = new Map();
    for (const row of store.rows.values()) {
      const norm = normPathKey(row.path);
      if (norm && !rowsByNormPath.has(norm)) rowsByNormPath.set(norm, row);
    }
    let changed = false;
    for (const j of jobs.jobs.values()) {
      if (!j || !j.thread) continue;
      const tree = jobTreePath(j);
      if (!tree) continue;
      const key = normPathKey(tree);
      const filed = filedOwnerPath(j);
      if (normPathKey(filed) !== normPathKey(j.ownerPath || "")) {
        // The owner record is the checkout that CONTAINS this run's worktree. File it on the tree instead — and
        // fall through, because a card moved onto a tree still needs that tree to have a row.
        jobs.setOwner(j.thread, filed);
        changed = true;
        log(`job ${j.id}: filed on ${cleanPath(filed)} — its run is in that worktree, not on the checkout that contains it`);
      }
      if (rowsByNormPath.has(key)) continue;
      // A directory that is not there yet is a spawn still in flight, not a tree git should be asked about: no git
      // call, and no miss recorded — the tree appears seconds later and the next pass sees it.
      if (!existsSync(tree)) continue;
      if (!force && Date.now() - (jobTreeMisses.get(key) || 0) < 12_000) continue;
      const res = await resolveJobTree({ job: j, projects: registry.projects, listWorktrees: scheduler.listWorktrees });
      if (!res.ok) {
        noteJobTreeMiss(key);
        if (!j.jobTreeNote || j.jobTreeNote !== res.why) {
          j.jobTreeNote = res.why;
          log(`job ${j.id}: no row for ${cleanPath(tree)} — ${res.why} (card stays unattached)`);
        }
        continue;
      }
      const adopted = await scheduler.adoptWorktree(res.project.name, res.path).catch(() => false);
      if (!adopted) {
        noteJobTreeMiss(key);
        continue;
      }
      rowsByNormPath.set(key, true);
      const adoptedKey = normPathKey(res.path);
      if (adoptedKey) rowsByNormPath.set(adoptedKey, true);
      jobTreeMisses.delete(key);
      delete j.jobTreeNote;
      jobs.setOwner(j.thread, res.path);
      changed = true;
      log(`job ${j.id}: attached to ${cleanPath(res.path)} — the board had no row for its tree, so git worktree list answered`);
    }
    if (changed) broadcastJobs();
  })().finally(() => {
    jobTreeReconciling = null;
  });
  return jobTreeReconciling;
}

// WHAT AN ATTACH PRESS MEANS. The reader may pick any tree; what they may NOT do is file a run that sits in
// `.worktrees/<name>` onto the checkout that contains it — that is the fallback that put job 24695761 on the main
// row. When the press names a parent, the real tree is resolved (git worktree list), its row is created or claimed,
// and the card is filed there; when git does not know the tree, the press is refused with the row named as missing
// rather than quietly accepted. A sibling tree is a deliberate re-point and is left alone.
async function resolveAttachTarget({ job, path: asked }) {
  const root = worktreeRootIn(jobTreePath(job));
  if (!root) return { ok: true, path: asked };
  if (!isInsidePath(asked, root)) return { ok: true, path: asked };
  const resolved = await resolveJobTree({ job, projects: registry.projects, listWorktrees: scheduler.listWorktrees });
  const meaning = attachMeaning({ job, asked, resolved });
  if (meaning.action === "refuse") return { ok: false, error: meaning.why };
  if (meaning.action === "allow") return { ok: true, path: meaning.path };
  const adopted = await scheduler.adoptWorktree(resolved.project.name, meaning.path).catch(() => false);
  if (!adopted) {
    return {
      ok: false,
      error: `the row for ${meaning.path} is missing — git lists the tree, but the board could not create its row, so the card was not filed on ${cleanPath(asked)}`,
    };
  }
  return { ok: true, path: meaning.path, redirectedFrom: cleanPath(asked) };
}
// The restart controller: the queue, the provider-key preflight, the one-terminal-status snapshot, the
// real-turn proof and the single resume wake. Declared before the assistant because the assistant is
// handed its `request` as the one act it cannot perform itself.
let restart = null;
// Declared before the job stream that feeds it: a job event arrives on the same tick as construction, so the release
// sweep is armed here as an optional hook and filled in below, once its store exists.
let scheduleReleaseSweep = null;
// Declared before the job stream that feeds it: a job event arrives on the same tick as construction,
// and the observer is optional until the assistant exists.
let assistant = null;
// Declared before the job stream that feeds it. The naming policy itself is created below, once the ledger and the
// panel's own worktree cut are wired; an event that arrives before then is not lost — the 10-second title sweep
// emits again for any card that still has no name.
let naming = null;
// Declared before the job stream that feeds it, for the same reason as the three above — and for a harder one: the
// job store's own constructor restores the persisted cards and measures the trees of the ones a restart cut off,
// and a measured card's finalise/emit pair reaches the handler below DURING that construction, before the `const`
// further down this file has run. A null here is the handler skipping what it cannot do yet, not a failure: the
// boot pass at the descriptions' own creation and the held store's boot replay both run after this point and
// cover the window. (Measured: two "Cannot access 'descriptions' before initialization" lines per boot, and the
// same for `heldDraining` on any boot that finds a hold open.)
let descriptions = null;
let heldDrainReady = false;
// The reader's held replies (state/held-replies.json): a message typed while its agent was still turning, stored
// BEFORE any turn is accepted so a restart cannot drop it. Declared HERE because the job event stream below reads
// `openCount()` on every settle, and an event can arrive while this file is still wiring itself up.
const heldReplies = createHeldReplies({ file: path.join(config.stateDir, "held-replies.json"), onLog: log });
heldReplies.load();
const jobs = new Jobs({
  config,
  // The same supervisor server.js holds: a job that settles kills whatever its turn started, and a shutdown
  // walks one list. A Jobs built by a test passes its own or none.
  children: panelChildren,
  onEvent: (evt) => {
    // A job frame that moved a status goes through `broadcastJobEvent`: the jobs pane and the cached board change in
    // ONE breath. Everything else (console lines, titles, stats) is an ordinary frame and only invalidates.
    guard("event broadcast", () => broadcastJobEvent(evt));
    guard("worktree adopt", () => adoptFromJob(evt));
    // Every event that carries a session title is a chance to give a tree the name its run chose for it — the
    // sweep that emits on the first title, the run's own events, and the settle that follows. The policy (which
    // tree, which run, and the ledger that allows it exactly once) is lib/worktree-naming.js; a rename is never
    // worth failing a job event over, so the whole call is fire-and-forget.
    guard("worktree naming", () => void naming?.consider(evt?.job));
    // A run that just arrived (or changed) is a new chance to learn what a tree was started to do: the earliest
    // brief in a tree is in this store, and a harvest is collapsed into one pass per couple of seconds.
    guard("description harvest", () => descriptions?.harvest());
    // A settled turn is the moment a release request can be acted on — and only then: the request was recorded as the
    // run ended, and this sweep is a different pass of this process, never a step inside the run.
    guard("release sweep", () => scheduleReleaseSweep?.());
    // A turn that just ended is the moment the reply the reader held behind it goes out: the record is on disk
    // (lib/held-replies.js), the acceptance is the reply route's own (`startThreadReply`), and the claim makes the
    // page's drain and this panel's replay unable to start two turns for one hold. Cheap when nothing is held.
    // Gated on `heldDrainReady`: a settle the store's own constructor reports lands before `drainHeldReplies`'
    // dependencies exist, and the boot replay covers the window.
    guard("held drain", () => {
      if (heldDrainReady && !isLiveJobStatus(evt?.job?.status) && heldReplies.openCount()) void drainHeldReplies({ why: "a turn settled" });
    });
    guard("assistant observation", () => assistant?.observe(evt));
  },
  onLog: log,
  // Read per question, not once at boot: the file is small and the gateway re-reads it too, so a countdown
  // matches the wait the gateway is actually enforcing.
  clarifyWindow: () => clarifyWindowSeconds(),
  // THE SHAPE GATE IS ON in the panel that owns real runs. A clarify over 500 words or with fewer than four
  // clickable choices is bounced back to the asking agent once (lib/jobs.js, lib/jobs/control.js `bounceClarify`);
  // a second bad ask is raised with a visible warning, never refused. A bare Jobs (a test, a tool) leaves it off.
  clarifyShape: true,
  // The same for an approval, which the gateway gives up on at `approvals.timeout`: without it the card kept
  // offering "Allow once" long after the gateway had already denied the command and moved on.
  approvalWindow: () => approvalWindowSeconds(),
  // The run's own end is when a stage's hold stops being a wait: the sweep is asked for HERE, one event-loop turn
  // after the settle stamped the hold, rather than on the ticker's next minute. The ticker stays as the door for a
  // hold whose run the store never saw end (a restart, a dropped stream) — two doors into one compare-and-set, and the
  // advance itself is idempotent (lib/task-pipeline-drive.js writes the decision it read).
  onStageSettled: () => {
    void tickPipelineWaits();
  },
});
// The statuses the board is BUILT with, so the first frame after a restart can still say whether it moved one: the
// store has loaded its persisted cards by this point, and that is the list a snapshot built now would carry.
for (const j of jobs.list()) rememberJobStatus(String(j.thread || j.id || ""), String(j.status || ""));
// Which branch a cut for a project starts from, when the reader has named one. Read per cut rather than copied at
// boot: the settings save updates the registry's record, and the very next SPAWN must cut from the new branch without
// a restart. `registry` is built above this point; a project absent from it is answered as no branch (the checkout's
// own ref). THE THIRD ARGUMENT IS THE CHECK (queue row 1217): the `turnoverRef` stamp the last ref read left on the
// store record. A branch it found ABSENT is not answered, and one it found RENAMED is answered under its new name, so
// a SPAWN cannot start from the name the board has stopped offering.
jobs.turnoverBranchFor = turnoverLookup({ registry, config, resolved: (name) => store.projects.get(name)?.turnoverRef || null });
// Which BASE-REF KIND a cut for this project is made on: the checkout's branch, the branch the project names, or a
// local turnover branch the panel finds (lib/turnover-base.js). Read per cut for the same reason as the branch name -
// the settings save updates the registry's record and the very next SPAWN must obey the new kind.
jobs.baseRefKindFor = baseRefKindLookup({ registry, config });
// WHICH TURNOVER BRANCH A FEATURE'S CONTAINER IS, and the policy that decides whether a cut makes one. Read per cut,
// like the two lookups above: the settings save updates the record the very next cut reads. `lib/project-turnover.js`
// `planTurnoverCut` answers reuse (the project files a branch under this key), cut (a landing cut makes its own, no
// ask), ask (a non-landing caller's card) or `ok: false` (a landing cut that names no key).
jobs.turnoverCutFor = (name, key = "", opts = {}) => {
  const project = (registry.projects || []).find((p) => p && p.name === name) || (config.projects || []).find((p) => p && p.name === name) || null;
  return planTurnoverCut({ project, key, name: opts.name || "", at: opts.at instanceof Date ? opts.at : new Date(), landing: opts.landing === true });
};
// THE PROJECT RECORD A NAME STANDS FOR, for the container plan's own two questions (queue row 1794): which branch a
// cut would stand on, and whether the project's turnover list still NAMES it - the field the refusal used to blame.
// The same lookup `turnoverCutFor` makes, handed back rather than planned from, so the cut and the pre-flight read one
// record instead of two.
jobs.projectRecordFor = (name) =>
  (registry.projects || []).find((p) => p && p.name === name) || (config.projects || []).find((p) => p && p.name === name) || null;
// THE REGISTRY'S WRITER, handed to the cut so a landing cut files the turnover branch it just made under its key
// BEFORE the next cut for that key asks. One entry per key, accumulating: `rememberTurnoverBranch` appends and never
// overwrites an earlier key, and `jobs.makeWorktree` only calls this for a container it actually cut.
jobs.rememberTurnoverFor = (name, branch = "", key = "") => rememberTurnoverBranch(name, branch, key);
// RULE 5: ONE CAMPAIGN, ONE PROJECT. The cut's own turnover lookups above are scoped to ONE project, so only the
// registry can answer whether another project already files the key. Read per cut, like the lookups beside it.
jobs.campaignOwnerFor = (name, key = "") =>
  turnoverKeyOwner({ projects: projectsOf(registry), project: { name: String(name || "") }, key });
// THE CARD a spawn's auto-cut parks on under `ask`/`one-per-feature`: the answer creates the feature's container, and
// then RESUMES the same queue row as a fresh cut. `allowTurnoverAsk` owns that half (lib/turnover-ask.js): the container
// is cut and joined to the project's list, the row is released from its park, and the ordinary spawner cuts the child
// from the container and starts the worker. `prompt` and `row` are the cut's own - the row is what parks and the prompt
// is what the restart is asked with - so the answered card rebuilds the same cut rather than a lookalike.
// A DENY and an EXPIRY need nothing here: the record stops being pending, the row's `permission` hold reads false and
// the queue settle returns it to `queued` with the record's reason (lib/assistant/queue.js).
jobs.requestTurnoverBranch = ({ project, key = "", branch = "", tree = null, policy = "", why = "", prompt = "", row = null, rowOnly = false, assistantId = null, todos = [], kind = null, from = null, phrase = null } = {}) => {
  const found = (registry.projects || []).find((p) => p && p.name === project) || null;
  const rowId = Number(row) > 0 ? Number(row) : null;
  return remoteWrites.request({
    kind: "turnover",
    worktree: String(found?.path || ""),
    project,
    branch,
    title: `${project}: new turnover branch ${branch}`,
    command: `add the feature's turnover branch ${branch} to ${project}${key ? ` (key ${key})` : ""}`,
    description:
      `this project's turnover policy is ${policy}, so a new turnover branch waits for you. Allow creates the feature container and cuts the implementation tree from it, starting the row the cut asked for; Deny cuts nothing and leaves the project as it is.`,
    allowed: ["once", "deny"],
    grants: false,
    dedupeKey: `turnover-branch:${project}:${branch}`,
    resume: async () =>
      allowTurnoverAsk({
        assistant,
        jobs,
        repoDir: String(found?.path || ""),
        project,
        mainBranch: found?.mainBranch || null,
        key,
        branch,
        rowId,
        assistantId,
        prompt,
        todos: Array.isArray(todos) ? todos : [],
        tree: String(tree || "").trim() || null,
        extra: { kind: kind || undefined, from: from || undefined, phrase: phrase || undefined, rowOnly: rowOnly === true ? true : undefined },
        remember: (made, madeKey) => rememberTurnoverBranch(project, made, madeKey),
      }),
  });
};
// THE FRESH-BASE CARD (reader decision 2026-12-01, item 2). A cut from main whose checkout is dirty or diverged parks
// the row here with three routes: stash and fast-forward, cut from the remote, or cancel. The record is a permission
// record that GRANTS NOTHING (grants: false) - the panel is asking which way to cut, not for a push - so its three
// answers are its own words rather than once/session/always/deny. The answer is resumed by the one route the panel's
// permission box and the popup share; the choice is read back off the record because a resume runs after `answer()`.
jobs.requestFreshBase = ({ project, row = null, rowOnly = false, assistantId = null, branch = "", upstream = "", behind = 0, ahead = 0, dirty = 0, files = [], why = "", prompt = "", todos = [], kind = null, from = null, phrase = null, title = "" } = {}) => {
  const found = (registry.projects || []).find((p) => p && p.name === project) || null;
  const rowId = Number(row) > 0 ? Number(row) : null;
  const id = `rw_fresh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return remoteWrites.request({
    id,
    kind: "fresh-base",
    worktree: String(found?.path || ""),
    project: project || "",
    branch,
    remote: String(upstream || "").split("/")[0] || "",
    title: String(title || "").trim() || `${project || "this project"}: main is not fresh - ${why}`,
    command: `before cutting from ${branch || "main"} in ${project || "this project"}: compare the checkout with ${upstream || "its upstream"}`,
    description:
      `${why}. There are ${Number(behind) || 0} commit(s) to take and ${Number(ahead) || 0} of the checkout's own` +
      `${Number(dirty) ? `, with ${Number(dirty)} uncommitted file(s)` : ""}. ` +
      `"${FRESH_BASE_LABELS["stash-ff"]}", "${FRESH_BASE_LABELS["cut-from-remote"]}", or "${FRESH_BASE_LABELS.cancel}".`,
    allowed: FRESH_BASE_CHOICES,
    grants: false,
    dedupeKey: `fresh-base:${project}:${branch || "main"}:${rowId ?? "no-row"}`,
    resume: async () => {
      const state = remoteWrites.status(id);
      const choice = String(state?.choice || "").trim().toLowerCase();
      if (!choice || choice === "cancel") return { ok: true, cancelled: true, row: rowId };
      const repoDir = String(found?.path || "").trim();
      if (!repoDir) return { ok: false, error: `the project ${project || "(none)"} has no checkout directory to act on` };
      const applied = await applyFreshBaseChoice({ repoDir, branch: branch || "main", upstream, choice });
      if (!applied.ok) return { ok: false, error: applied.error || "the fresh-base route failed" };
      const extra = { kind: kind || undefined, phrase: phrase || undefined, skipFreshBase: true, rowOnly: rowOnly === true ? true : undefined };
      // `cut-from-remote` names the remote's main on the restarted line: the checkout is never touched, and the cut
      // starts at the tip the reader was shown. `stash-ff` leaves the fresh checkout as the parent, so no FROM is added.
      if (choice === "cut-from-remote") extra.from = upstream || `origin/${branch || "main"}`;
      else if (from) extra.from = from;
      const started = await resumeRowAfterAsk({ assistant, rowId, assistantId, project, prompt, todos, extra });
      return { ok: Boolean(started.ok), choice, stash: applied.stash || null, sha: applied.sha || null, row: rowId, started, error: started.ok ? "" : started.error || "" };
    },
  });
};
jobs.adoptTree = (name, treePath) => scheduler.adoptWorktree(name, treePath).catch(() => false);
// Where the work of a card whose run the gateway has forgotten still is: the tree the turn ran in, and the PR its
// branch has. Read from the board's own rows — a scan already carries the PR per branch (lib/scheduler.js), so this
// is a lookup, not a measurement: no git call, no gh call, and nothing the boot reconcile would have to pay per
// card. The manual press is its only caller.
function gonePointers(id) {
  const j = jobs.get(id);
  if (!j) return null;
  const store = scheduler.store;
  // The row to look for is the one carrying the RUN'S tree (cwd first): a card whose owner is the containing
  // checkout must not make the board offer the checkout's row as the place that work is.
  const wanted = [jobTreePath(j), j.worktreePath, j.cwd].filter(Boolean).map(normPathKey);
  // The rows are the store's, keyed by "<project>::<path>", so the search walks that store's own project names:
  // discovery publishes a project to the registry on its own clock, and a press must not miss a row that is already
  // on the board just because the registry has not named its project yet.
  let found = null;
  for (const name of store.projects.keys()) {
    const hit = (store.rowsFor(name) || []).find((r) => wanted.includes(normPathKey(r.path))) || null;
    if (hit) {
      found = { project: store.projects.get(name), row: hit };
      break;
    }
  }
  const row = found?.row || null;
  const pr = row?.pr || null;
  return {
    worktree: row?.path || jobTreePath(j) || j.worktreePath || j.cwd || null,
    branch: row?.branch || j.branch || null,
    // The scan's PR index carries the number, the state and the title; the URL is the one form of a pointer the
    // console renders as a link, and it comes from the project's host record — the same template the board's PR cell
    // uses. No host mapping means no URL: the console then shows the PR number and says where the mapping is missing
    // rather than sending the reader to a github.com page that may not exist.
    pr: pr
      ? {
          number: pr.number,
          state: pr.state || null,
          title: pr.title || null,
          url: hosts.linkFor(found?.project || { name: "" }, "pull", { pr: pr.number, branch: row?.branch, sha: row?.head, main: found?.project?.mainBranch }).url || null,
        }
      : null,
  };
}

// ---- the permission history ---------------------------------------------------------------------------------------
// Every approval request the panel's transport has held, and how each one ended. The record is written when the
// request ARRIVES and when it SETTLES, so a decision outlives the pending map, the run it belonged to and a restart.
// lib/paths.js owns the file's spelling; a bare Jobs-less tool passes no path and writes nothing.
const permissionsHistory = new PermissionsHistory({ file: config.permissionsHistoryFile, log });

// Where a request belongs: the WTGUI_THREAD the transport plugin echoes back names the agent that is blocked, and the
// job store knows that agent's turn, run, tree and assistant. A thread the board does not know resolves to nothing,
// and the row then says the thread and no run rather than inventing one.
function approvalWhere(thread) {
  const t = String(thread || "").trim();
  if (!t) return {};
  let job = null;
  try {
    job = (jobs.list() || []).find((j) => String(j.thread || "") === t) || null;
  } catch {
    job = null;
  }
  if (!job) return {};
  // ONE placement for both feeds (lib/run-permissions.js `placeOfJob`): a transport request and a run's own request
  // name the same turn, tree and assistant in the same words, because both read the job's own record.
  const place = placeOfJob(job, placementLookups(jobs));
  return {
    ...place,
    assistantName: place.assistantId ? jobs.assistantNameFor?.(place.assistantId) || "" : "",
  };
}

// THE RUN-MIRRORED HALF of the same record. An approval a RUN is parked on is drawn from the job (lib/jobs.js
// `j.approval`) and is never presented to the transport above, so that transport's hook can never write it. This is
// the one bridge: `onApproval` records the ask, the answer and the expiry; `live` is the run approvals the popup may
// answer right now; `answer` sends the popup's press through the same `jobs.approve` the board's card uses. Wired
// here because the store must exist first; a hook that throws is a log line, never a lost event.
const runApprovals = createRunApprovalBridge({
  jobs,
  permissions: permissionsHistory,
  nameForAssistant: (id) => jobs.assistantNameFor?.(id) || null,
  log,
});
jobs.onApproval = (evt) => guard("run approval history", () => runApprovals.onApproval(evt));

// Human side of the Hermes approval-transport contract: the plugin presents, the panel answers,
// the host decides. Nothing here can approve anything by itself.
//
// TWO THINGS HAPPEN ON EVERY EVENT: the page is told (broadcast, as before) and the durable record is written. A
// request that ARRIVES is recorded with its exact text, the choices the host allowed, the run behind it and the
// gateway's one-line policy note; a request whose window closed with nobody answering is recorded as EXPIRED, never as
// the `deny` the sweep has to send the waiting host - nobody chose that, and the history must not say they did.
const approvals = new Approvals({
  onEvent: (evt) => {
    try {
      if (evt?.type === "approval" && evt.request) {
        permissionsHistory.ask({ ...evt.request, ...approvalWhere(evt.request.thread) });
      } else if (evt?.type === "approval-answered" && evt.timeout) {
        const row = permissionsHistory.find(evt.id);
        // Stamped at the DEADLINE, not at the sweep that noticed it: the row reports when the window actually closed.
        permissionsHistory.expired(evt.id, {
          why: "timed out",
          at: row?.deadline ? new Date(Number(row.deadline)).toISOString() : null,
        });
      }
    } catch (e) {
      log(`permissions history: could not record ${String(evt?.id || evt?.request?.id || "a request")} (${String((e && e.message) || e)})`);
    }
    broadcast(evt);
  },
});

// THE APPROVAL TRANSPORT'S OWN COPY OF A REBUILT REQUEST (lib/approvals.js). A run's approval normally lives on the
// job's card and in the permission history; a run that REPORTS `waiting_for_approval` has its box rebuilt from the
// run's own `pending_controls` (`jobs.adoptParkedApproval`), and before this the transport never heard of it: its
// plugin went on polling `GET /api/approvals/<prompt id>` and was told the request was unknown, so the request was
// drawn as an ORPHAN with one Dismiss and the answer never reached the run. Registering it LIVE with its poll stamp
// makes the asker's re-ask answer `pending` and the real choices answer through `jobs.approve`; `retire` hands that
// copy the decision the run took, so the poll ends with a verdict either way.
jobs.registerApproval = (job, approval) => {
  const a = approval || {};
  const id = String(a.requestId || "").trim();
  if (!id) return null;
  return approvals.present(
    {
      request_id: id,
      command: String(a.command || ""),
      allowed_choices: Array.isArray(a.choices) && a.choices.length ? a.choices.map(String) : ["once", "deny"],
      timeout_seconds: Number(a.timeoutSeconds) || undefined,
      thread: String(job?.thread || ""),
      surface: "gateway run",
      ...approvalWhere(job?.thread || ""),
    },
    {
      asker: "run",
      pulledAt: Date.now(),
      receivedAt: Date.parse(String(a.at || "")) || Date.now(),
      deadline: Number(a.deadline) || 0,
    },
  );
};
jobs.retireApproval = (job, id, opts = {}) => approvals.retire(id, { choice: opts.choice || "deny", by: opts.by || "run" });

// ---- who may put a branch on a remote ------------------------------------------------------------
// The reader's rule: a worktree the panel cuts is LOCAL ONLY unless the work is going to land. The setting
// (`remoteBranchPolicy`) is the standing answer, the permission box is how an exception is granted, and the
// installed pre-push guard is what makes the default hold against a worker's own `git push`. Three surfaces, one
// decision — RemoteWrites owns it, this block is only the wiring.
//
// Which worktrees carry the guard, and when it went in. git holds the hooks path itself; this is the panel's list
// of what it installed, so the Settings row can report it without walking 90 repositories' git dirs.
function readGuardRecord() {
  try {
    const raw = JSON.parse(readFileSync(config.pushGuardFile, "utf8"));
    return raw && typeof raw === "object" && raw.trees ? raw : { version: 1, trees: {} };
  } catch {
    return { version: 1, trees: {} };
  }
}
function writeGuardRecord() {
  try {
    mkdirSync(path.dirname(config.pushGuardFile), { recursive: true });
    writeFileSync(config.pushGuardFile, `${JSON.stringify(guardRecord, null, 2)}\n`, "utf8");
  } catch (e) {
    log(`could not write ${config.pushGuardFile}: ${String((e && e.message) || e)}`);
  }
}
const guardRecord = readGuardRecord();

// The url the guard calls back on. Loopback on purpose: the hook runs on this box, and a loopback request is never
// challenged for the panel token (authorised), so the guard needs no secret of its own.
const guardPanelUrl = () => `http://127.0.0.1:${config.port}`;

// THE POLICY IN FORCE FOR ONE PROJECT. The global `remoteBranchPolicy` is the default for every checkout here; a
// project's own entry in config.json overrides it. That override is not a nicety: this panel and heroes-js LAND by
// pushing a branch and opening a PR, so a blanket local-only would refuse their own landing path, while every other
// repository on this box is local work whose child branches must merge into their parent instead of appearing on a
// shared remote. Unknown names and unreadable values fall back to the global (lib/remote-writes.js `policyForProject`).
//
// The legacy key is still READ (the brief paragraph in lib/jobs.js is built from it, and an install that never
// named the two controls must keep behaving as it did); it no longer DECIDES a push. lib/push-permissions.js is
// the decision, and the two are bridged below by `pushPermissionsForPath`.
const guardPathKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
function policyForProjectPath(projectPath, project = null) {
  if (project) return policyForProject(project, config.remoteBranchPolicy);
  const key = guardPathKey(projectPath);
  const found = key ? registry.projects.find((p) => guardPathKey(p.path) === key) || null : null;
  return policyForProject(found, config.remoteBranchPolicy);
}

// The TWO CONTROLS in force for one project: project's own value, else the repository's defaults, else the shipped
// `always-ask`, with `never` absolute and a repo force-override winning over the project's own (lib/push-permissions.js
// `resolvePushPermissions`). Every surface that has to know — the guard's files, the card's selects, the permission
// box, the assistant's endpoint — calls this one function rather than re-deriving precedence.
// The project a path belongs to. The exact match is a project's OWN CHECKOUT; anything inside it is that project's
// worktree, and a worktree is governed by the project that owns it. This used to be an exact compare, so a guard
// handed a tree's path (a worker's cwd in `.worktrees/<name>`) found no project at all and fell back to the shipped
// `always-ask` — a project whose controls allow a push would still be asked, purely because the question was asked
// about its worktree instead of its checkout. Longest prefix wins, the same rule `projectOfTree` uses.
function projectForPath(projectPath, project = null) {
  if (project) return project;
  const key = guardPathKey(projectPath);
  if (!key) return null;
  const exact = registry.projects.find((p) => guardPathKey(p.path) === key) || null;
  if (exact) return exact;
  let best = null;
  for (const p of registry.projects) {
    const pk = guardPathKey(p.path);
    if (!pk || !key.startsWith(`${pk}/`)) continue;
    if (!best || pk.length > guardPathKey(best.path).length) best = p;
  }
  return best;
}
function pushPermissionsForPath(projectPath, project = null) {
  return resolvePushPermissions(projectForPath(projectPath, project), config);
}

// The SAME precedence for the legacy boolean (lib/remote-writes.js `allowPushWithoutAskingFor`), kept beside the
// policy resolver because lib/jobs.js reads it when it composes a brief's paragraph.
function allowPushWithoutAskingForPath(projectPath, project = null) {
  return allowPushWithoutAskingFor(projectForPath(projectPath, project), config);
}

// The project a tree belongs to: what a REPLY's brief needs in order to quote the right policy and the right remote.
// The panel's own guard record names the project of every tree it cut; a tree it did not cut sits under its project's
// directory, so the longest project path that prefixes it is the second answer. null = nobody owns it, and the global
// policy applies.
function projectOfTree(dir) {
  const key = guardPathKey(dir);
  if (!key) return null;
  const recorded = guardRecord.trees[normTree(dir)]?.projectPath;
  if (recorded) {
    const hit = registry.projects.find((p) => guardPathKey(p.path) === guardPathKey(recorded));
    if (hit) return hit;
  }
  let best = null;
  for (const p of registry.projects) {
    const pk = guardPathKey(p.path);
    if (pk && (key === pk || key.startsWith(`${pk}/`)) && (!best || pk.length > guardPathKey(best.path).length)) best = p;
  }
  return best;
}

// THE TREES A GUARD MAY LET PUSH WITHOUT ASKING - the landing mark, filtered by the kind gate. Only a turnover tree,
// or one the reader personally lifted, may hold a landing grant (lib/push-permissions.js `treeKindRefusal`), so a mark
// written onto a local-only tree by a cut made before this rule is dropped here rather than written into a hook's
// landing file, where the pre-push hook would honour it without ever asking the panel.
function landingGrantTrees() {
  const out = [];
  for (const key of remoteWrites.landing) {
    const rec = guardRecord.trees[key] || null;
    const tree = rec?.path || key;
    let kindRec = null;
    try {
      kindRec = jobs.treeKindFor({ tree, branch: rec?.branch || null });
    } catch {
      kindRec = null;
    }
    const refusal = treeKindRefusal({ tree, kind: kindRec?.kind || null, lifted: kindRec?.lifted === true, preLiftedBy: kindRec?.preLiftedBy || null });
    if (refusal) {
      log(`landing grant dropped: ${cleanPath(tree)} (${refusal})`);
      continue;
    }
    out.push(tree);
  }
  return out;
}

// Install (or refresh) the guard for ONE worktree and remember it. Called the moment the panel cuts a tree, and by
// the Settings button for trees that predate this feature.
async function installGuardFor({ projectPath, worktree, branch = null, landing = false, project = null }) {
  // `project` is the registry record when the caller has it (the spawn path does); a Settings install passes the path
  // alone. Either way the guard's own copy of the policy is the PROJECT's, not the global one.
  const policy = policyForProjectPath(projectPath, project && typeof project === "object" ? project : null);
  // THE LANDING GRANT, GATED ON THE KIND. A landing mark is the panel's standing "this tree may push" answer, and the
  // reader's rule is that only a turnover tree - or one the reader personally lifted - may be granted one. A cut that
  // asked to land a local-only tree still gets its guard installed; it simply does not get the mark, and the refusal
  // is written down with the tree's name and kind (lib/push-permissions.js `treeKindRefusal`). The guard itself then
  // decides the push on its own files, exactly as before.
  let landingKind = null;
  if (landing) {
    try {
      landingKind = typeof jobs.treeKindFor === "function" ? jobs.treeKindFor({ tree: worktree, branch }) : null;
    } catch {
      landingKind = null;
    }
  }
  const landingRefusal = landing
    ? treeKindRefusal({
        tree: worktree,
        kind: landingKind?.kind || null,
        lifted: landingKind?.lifted === true,
        preLiftedBy: landingKind?.preLiftedBy || null,
      })
    : null;
  const grantLanding = Boolean(landing) && !landingRefusal;
  if (landingRefusal) log(`landing grant refused: ${cleanPath(worktree)} (${landingRefusal})`);
  // The two controls, resolved for this project and written into the guard's own files. The guard reads those files,
  // not the panel's memory: a push has to be decided with the panel down, and a default it assumed would be a
  // permission nobody granted.
  const push = pushPermissionsForPath(projectPath, project && typeof project === "object" ? project : null);
  const out = await installGuard({
    projectPath,
    worktree,
    panelUrl: guardPanelUrl(),
    timeoutSeconds: config.remoteWriteSeconds,
    policy,
    landing: grantLanding ? [...landingGrantTrees(), worktree] : landingGrantTrees(),
    pushPermissions: { newBranches: push.newBranches, existingBranches: push.existingBranches },
    log,
  });
  if (!out.ok) return out;
  // A tree started to LAND is allowed to push by design; recorded on the panel side too, so the guard's own file
  // and this process agree about it. A local-only tree is not marked - see `landingRefusal` above.
  if (grantLanding) remoteWrites.markLanding(worktree);
  guardRecord.trees[normTree(worktree)] = {
    tree: normTree(worktree),
    path: cleanPath(worktree),
    project: (project && typeof project === "object" ? project.name : project) || path.basename(projectPath || ""),
    projectPath: cleanPath(projectPath || worktree),
    branch: branch || null,
    landing: grantLanding,
    landingRefused: landingRefusal || null,
    // The policy this tree's guard was actually written with, so the Settings row can never show the global one for a
    // project that overrides it.
    policy,
    // …and the two controls it was written with, for the same reason.
    newBranches: out.newBranches,
    existingBranches: out.existingBranches,
    dir: out.dir,
    at: new Date().toISOString(),
  };
  writeGuardRecord();
  log(`push guard installed: ${cleanPath(worktree)} -> ${out.dir} (new ${out.newBranches}, existing ${out.existingBranches}, policy ${policy}${policy !== config.remoteBranchPolicy ? ` — this project's own, the global is ${config.remoteBranchPolicy}` : ""}${grantLanding ? ", started to land" : ""})`);
  return { ...out, policy, landingRefused: landingRefusal || null };
}

// The panel's own worktree creation (lib/jobs.js calls this) — the one place a spawned tree is cut, so it is the
// one place the guard has to go in.
jobs.afterWorktreeCreate = async ({ repoDir, path: tree, branch, landing }) => {
  try {
    const project = registry.projects.find((p) => normPathKey(p.path) === normPathKey(repoDir));
    // The record, not its name: it carries this project's own `remoteBranchPolicy`, which is what the guard must obey.
    return await installGuardFor({ projectPath: repoDir, worktree: tree, branch, landing, project: project || null });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
};

// Every guard the panel installed gets the current setting and the current landing list written into it. Cheap: a
// handful of one-word files, one call per project.
async function refreshGuards() {
  const dirs = new Map();
  for (const rec of Object.values(guardRecord.trees)) if (rec?.projectPath) dirs.set(normTree(rec.projectPath), rec.projectPath);
  const landing = landingGrantTrees();
  const out = [];
  for (const [key, projectPath] of dirs) {
    // Each project's guard gets ITS policy: a settings change of the global must not overwrite a project that
    // carries its own answer, and an "Always allow" click must not turn every other checkout's default off either.
    const policy = policyForProjectPath(projectPath);
    const push = pushPermissionsForPath(projectPath);
    const r = await refreshGuardFiles({ projectPath, panelUrl: guardPanelUrl(), timeoutSeconds: config.remoteWriteSeconds, policy, landing, pushPermissions: { newBranches: push.newBranches, existingBranches: push.existingBranches }, log });
    out.push({ project: key, policy, newBranches: push.newBranches, existingBranches: push.existingBranches, ...r });
  }
  return out;
}

// What the Settings row reports, and what the tests read: which trees carry the guard, what it replaced, and which
// of them were started to land. The record is the panel's own — this is one file read, never a git call per tree.
function guardReport() {
  const trees = Object.values(guardRecord.trees || {});
  const projects = new Set(trees.map((t) => normTree(t.projectPath)).filter(Boolean));
  return {
    file: config.pushGuardFile,
    count: trees.length,
    projects: projects.size,
    landing: [...remoteWrites.landing],
    dirs: [...new Set(trees.map((t) => t.dir).filter(Boolean))],
    latest: trees
      .slice()
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 8)
      .map((t) => ({ tree: t.path, project: t.project, branch: t.branch, landing: Boolean(t.landing), at: t.at })),
  };
}

// Where the two push controls are WRITTEN. Two shapes, because they live in two places:
//
//   * `pushPermissions.repos[<repo>]` — a remote repository's defaults and its force-override, a top-level key, so
//     `patchPanelConfig` can assign it;
//   * `projects[].pushNewBranches` / `projects[].pushExistingBranches` — one project's own answer, inside an array
//     element, which a top-level assignment would replace with a single object. A project the file does not name yet
//     gets a minimal entry — its NAME, and nothing else — rather than a refusal: every project on the board is allowed
//     a row here, discovered or configured.
//
// WHY THE NEW ENTRY CARRIES NO PATH. A `projects[]` row is merged onto the scanned repository BY NAME
// (lib/projects.js: `merged.push({ ...p, ...(explicit.get(name) || {}) })`), so discovery already supplies the path
// of the folder it walked. A path written here is a second copy of that fact — and it is the path of ONE MACHINE, in
// the reader's own config.json, which is meant to travel. It was also what broke this repo's gate: while config.json
// was tracked, tools/absolute-paths.mjs froze it at the six paths it already carried, and the entry this route wrote
// made the seventh, so landing one project's push setting meant deleting the path by hand. The file has since moved
// out of the repo (config.example.json is the template), which makes the entry harmless rather than right.
// An entry that already has a path keeps it: this writer only ever adds the two keys it was asked to set and never
// rewrites the rest of the record.
//
// Both writers write atomically, apply the change to the in-memory config AND the registry record the page draws
// from, then rewrite every installed guard's own copies and broadcast. A guard left reading the old answer is the
// exact defect this feature exists to remove.
const PUSH_KIND_KEY = { new: "newBranches", existing: "existingBranches" };

async function readPanelConfigFile() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch {
    return {};
  }
}

function pushKindOf(kind) {
  return PUSH_KIND_KEY[String(kind || "").trim()] || null;
}

async function setRepoPushSetting(repo, patch, { by = "reader" } = {}) {
  const key = String(repo || "").trim();
  if (!PUSH_REPO_KEYS.includes(key)) {
    return { status: 400, error: `repo must be one of: ${PUSH_REPO_KEYS.join(", ")}` };
  }
  const raw = await readPanelConfigFile();
  const block = raw.pushPermissions && typeof raw.pushPermissions === "object" ? raw.pushPermissions : {};
  const repos = block.repos && typeof block.repos === "object" ? block.repos : {};
  const rec = repos[key] && typeof repos[key] === "object" ? repos[key] : {};
  if (patch.newBranches !== undefined) rec.newBranches = pushChoiceFrom(patch.newBranches, DEFAULT_PUSH_CHOICE);
  if (patch.existingBranches !== undefined) rec.existingBranches = pushChoiceFrom(patch.existingBranches, DEFAULT_PUSH_CHOICE);
  if (typeof patch.force === "boolean") rec.force = patch.force;
  repos[key] = rec;
  block.repos = repos;
  raw.pushPermissions = block;
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the setting: ${String((e && e.message) || e)}` };
  }
  config.pushPermissions = block;
  await refreshGuards();
  // THE FRAME THE NEXT READ GETS CARRIES THIS SAVE (queue row 1384). A repository's defaults are drawn from the
  // snapshot's `settings` part, and a bare broadcast only marks a rebuild due: /api/state would answer the last built
  // text, which still holds the value from before the save. Every other settings route drops the part it moved before
  // it broadcasts (routes/settings.js); this write path lives in this file, so it does the same here.
  dropBoardText(["settings"]);
  broadcast({ type: "settings", settings: settingsOut() });
  log(`push controls: repo ${key} -> new ${rec.newBranches || DEFAULT_PUSH_CHOICE}, existing ${rec.existingBranches || DEFAULT_PUSH_CHOICE}${rec.force ? " (force-override ON)" : ""} (by ${by})`);
  return { ok: true, repo: key, record: rec, settings: settingsOut() };
}

async function setProjectPushSetting(name, patch, { by = "reader" } = {}) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"} — the control names a project on this board` };
  // A disabled select cannot send, but a hand-written request can: refuse rather than store an answer that the
  // repo's force-override would silently discard. A control that looks editable and is not is a lie; so is a save
  // that says "stored" when nothing will read it.
  const resolved = resolvePushPermissions(project, config);
  if (resolved.forced) {
    return {
      status: 409,
      error: `${name}'s push controls are set by ${resolved.repoLabel} (force-override is on) — change that repository's defaults, or turn the force-override off first`,
      settings: settingsOut(),
    };
  }
  const raw = await readPanelConfigFile();
  if (!Array.isArray(raw.projects)) raw.projects = [];
  const existing = raw.projects.find((p) => p && p.name === name) || null;
  // The row is built by ONE rule, in lib/push-permissions.js beside the four values it stores: a row the file already
  // holds keeps every field it has and gains only the keys this request named; a row it does not hold is the project's
  // NAME and those keys, and no path (the scan owns where the repository is, and config.json is gate-frozen at the
  // paths it already carried).
  const entry = projectPushRow(existing, name, patch);
  if (!existing) raw.projects.push(entry);
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the setting: ${String((e && e.message) || e)}` };
  }
  // What is in FORCE: the in-memory config (so the next spawn/reply reads it without a restart) and the registry's
  // own record (what settingsOut and the assistant endpoint answer from between discoveries).
  if (!Array.isArray(config.projects)) config.projects = [];
  let live = config.projects.find((p) => p && p.name === name) || null;
  if (!live) {
    // The same shape the file now carries, so the config in memory is the config a restart would boot: the row is a
    // name discovery merges onto the repository it scanned, not a second claim about where that repository lives.
    live = { name };
    config.projects.push(live);
  }
  if (patch.newBranches !== undefined) {
    live.pushNewBranches = entry.pushNewBranches;
    project.pushNewBranches = entry.pushNewBranches;
  }
  if (patch.existingBranches !== undefined) {
    live.pushExistingBranches = entry.pushExistingBranches;
    project.pushExistingBranches = entry.pushExistingBranches;
  }
  await refreshGuards();
  // THE SAME DROP THE REPOSITORY WRITE TAKES (queue row 1384): the project's pair is drawn from the snapshot's
  // `settings` part, so a bare broadcast leaves the read after the save answering the value from before it.
  dropBoardText(["settings"]);
  broadcast({ type: "settings", settings: settingsOut() });
  const after = resolvePushPermissions(project, config);
  log(`push controls: project ${name} -> new ${after.newBranches}, existing ${after.existingBranches} (by ${by})`);
  return { ok: true, project: name, resolved: after, settings: settingsOut() };
}

// ONE PROJECT'S RULES, replaced wholesale. The list lives on the project's own `projects[]` row, so this is the same
// read-modify-write `setProjectPushSetting` performs - with one difference that matters: the list is the reader's
// ORDER, so the row is rebuilt from the request rather than merged key by key, and an empty list removes the key
// (lib/project-rules.js `projectRulesRow` explains why absence is the empty value).
//
// The write has to reach FOUR places, or the chip lies until the next discovery pass: the file, the in-memory config
// (what a restart would boot), the registry's record (what `/api/project-rules` answers from), and the store's project
// record (what the snapshot carries, and what `patchProject` broadcasts as a `project` event so every other tab
// repaints the section its chip is drawn in).
async function setProjectRules(name, value, { by = "reader" } = {}) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"} - the rules belong to a project on this board` };
  const checked = validateRules(value);
  if (checked.error) return { status: 400, error: checked.error, rules: rulesFrom(project.rules) };
  const raw = await readPanelConfigFile();
  if (!Array.isArray(raw.projects)) raw.projects = [];
  const at = raw.projects.findIndex((p) => p && p.name === name);
  const existing = at >= 0 ? raw.projects[at] : null;
  const entry = projectRulesRow(existing, name, checked.rules);
  if (at >= 0) raw.projects[at] = entry;
  else raw.projects.push(entry);
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the rules: ${String((e && e.message) || e)}`, rules: rulesFrom(project.rules) };
  }
  if (!Array.isArray(config.projects)) config.projects = [];
  let live = config.projects.find((p) => p && p.name === name) || null;
  if (!live) {
    live = { name };
    config.projects.push(live);
  }
  if (entry.rules) live.rules = entry.rules.slice();
  else delete live.rules;
  const rules = checked.rules.slice();
  project.rules = rules;
  store.patchProject(name, { rules: rules.slice() });
  log(`project rules: ${name} -> ${rules.length} rule(s) (by ${by})`);
  return { ok: true, project: name, rules };
}

// ONE PROJECT'S GATE, replaced as one block: the fast command, the verify list and the full-suite policy. The same
// four-place write `setProjectRules` performs, because the same readers have to agree immediately: the file (what a
// restart boots), the in-memory config (what the prompt composer reads on the next run), the registry's record (what
// `/api/project-gate` and the bar answer from), and the store's project record (what the snapshot carries, and what
// `patchProject` broadcasts as a `project` event so every other tab repaints the section its chip sits in).
//
// The block is written even when all three fields are empty: an empty block is the reader's EXPLICIT "this project
// has no gate", and removing the key would silently turn that answer back into "not recorded yet".
async function setProjectGate(name, gate, { by = "reader" } = {}) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"} - the gate belongs to a project on this board` };
  const checked = validateGate(gate);
  if (checked.error) return { status: 400, error: checked.error, gate: gateFrom(project) };
  const raw = await readPanelConfigFile();
  if (!Array.isArray(raw.projects)) raw.projects = [];
  const at = raw.projects.findIndex((p) => p && p.name === name);
  const existing = at >= 0 ? raw.projects[at] : null;
  const entry = projectGateRow(existing, name, checked.gate);
  if (at >= 0) raw.projects[at] = entry;
  else raw.projects.push(entry);
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the gate: ${String((e && e.message) || e)}`, gate: gateFrom(project) };
  }
  if (!Array.isArray(config.projects)) config.projects = [];
  let live = config.projects.find((p) => p && p.name === name) || null;
  if (!live) {
    live = { name };
    config.projects.push(live);
  }
  // A copy rather than the request's object: the caller's body is not the panel's record.
  live.gate = { ...entry.gate, verify: entry.gate.verify.slice() };
  const saved = { ...entry.gate, verify: entry.gate.verify.slice() };
  project.gate = saved;
  store.patchProject(name, { gate: { ...saved, verify: saved.verify.slice() } });
  log(`project gate: ${name} -> fast ${saved.fast || "(none)"} | verify ${saved.verify.length} | full ${saved.full || "(none)"} (${saved.fullPolicy}) (by ${by})`);
  return { ok: true, project: name, gate: saved };
}

// ONE PROJECT'S LANDING POLICY: pr-only (open the PR and stop) or self-merge (open it and land it), or "" to clear the
// project's own value and let its remote repository's default decide. The same four-place write `setProjectGate`
// performs - the file, the in-memory config, the registry's record and the store's project record - because the chip,
// the route and the prompt composer all have to read the answer the reader just set.
//
// The resolved mode is stamped beside the block, never instead of it: `landing` is what the reader stated (or null)
// and `landingMode` is what is IN FORCE after the project -> repository -> shipped-default walk. Keeping both is what
// lets the chip say "self-merge - the shipped default for github/JLRoper" rather than pretending the reader wrote it.
async function setProjectLanding(name, mode, { by = "reader" } = {}) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"} - the landing policy belongs to a project on this board` };
  const checked = validateLanding(mode);
  if (checked.error) return { status: 400, error: checked.error };
  const raw = await readPanelConfigFile();
  if (!Array.isArray(raw.projects)) raw.projects = [];
  const at = raw.projects.findIndex((p) => p && p.name === name);
  const existing = at >= 0 ? raw.projects[at] : null;
  const entry = projectLandingRow(existing, name, checked.mode);
  if (at >= 0) raw.projects[at] = entry;
  else raw.projects.push(entry);
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the landing policy: ${String((e && e.message) || e)}` };
  }
  if (!Array.isArray(config.projects)) config.projects = [];
  let live = config.projects.find((p) => p && p.name === name) || null;
  if (!live) {
    live = { name };
    config.projects.push(live);
  }
  // The config in memory is the config a restart would boot: the block the file now carries, or no key at all.
  if (entry.landing) live.landing = { ...entry.landing };
  else delete live.landing;
  project.landing = entry.landing ? { ...entry.landing } : null;
  const resolved = resolveLanding({ project, gate: config });
  project.landingMode = resolved.mode;
  project.landingSource = resolved.source;
  project.landingRepo = resolved.repoLabel;
  project.landingRepoDefault = resolved.repoDefault === true;
  store.patchProject(name, {
    landing: project.landing ? { ...project.landing } : null,
    landingMode: project.landingMode,
    landingSource: project.landingSource,
    landingRepo: project.landingRepo,
    landingRepoDefault: project.landingRepoDefault,
  });
  log(`project landing: ${name} -> ${resolved.mode} (${resolved.source}) (by ${by})`);
  return { ok: true, project: name, landing: project.landing, mode: resolved.mode, source: resolved.source };
}

// ONE PROJECT'S TURNOVER BRANCHES, their policy, set or cleared. The same four-place write `setProjectRules`
// performs, because the same three readers have to agree immediately: the file (what a restart boots), the in-memory
// config (what the next cut asks `jobs.turnoverBranchFor`), the registry's record (what `/api/project-turnover` and
// the settings bar draw), and the store's project record (what the snapshot carries, so every other tab repaints the
// chip).
//
// `value` is the LIST (an array of names or `{ branch, key }`), the OLD single name, or `undefined` when the save only
// changes the policy or the base-ref kind. Clearing is a real save: `[]` (or `""`) removes the keys, and the project
// goes back to cutting from its checkout's own branch. The policy is written only when the caller names one.
// THE WRITE IS GUARDED BY WHAT THE CALLER READ (queue row 1465). A check holds the list it planned the retirement on;
// a reader's save that lands between that read and this write would be overwritten by the plan's full-list write, and
// the reader would watch their own edit vanish. `expect` is the signature of the list the caller planned from
// (`turnoverListSignature`, in entry order), and a file whose list no longer matches is REFUSED rather than written:
// the pass reports the refusal, the reader's save stands, and the next pass plans again from the list that survived.
// Absent `expect` is the ordinary save: unchanged behaviour for the route and the settings bar. The signature itself is
// lib/project-turnover.js `turnoverListSignature`, because the dry-run tool compares the same two lists before it writes.

async function setProjectTurnover(name, value, { by = "reader", baseRefKind = undefined, policy = undefined, expect = undefined } = {}) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"} - a turnover branch belongs to a project on this board` };
  // The branches, checked BEFORE anything is written: `undefined` leaves them exactly as they are, an array replaces
  // the list, and a string is the old one-entry request. A string is NORMALIZED to a one-entry list here and never
  // reaches the config row: `turnoverBranch` is a request alias now, and `turnoverBranches` is the only stored shape
  // (routes/project-turnover.js says the same on the wire).
  let entries;
  if (value === undefined) entries = undefined;
  else if (Array.isArray(value)) {
    const checked = validateTurnoverBranches(value);
    if (checked.error) return { status: 400, error: checked.error, turnoverBranch: turnoverBranchOf(project) };
    entries = checked.entries;
  } else {
    const checked = validateTurnoverBranch(value);
    if (checked.error) return { status: 400, error: checked.error, turnoverBranch: turnoverBranchOf(project) };
    entries = checked.branch ? [{ branch: checked.branch }] : [];
  }
  if (policy !== undefined) {
    const asked = String(policy ?? "").trim().toLowerCase();
    if (!TURNOVER_POLICIES.includes(asked)) {
      return { status: 400, error: `turnoverPolicy must be one of ${TURNOVER_POLICIES.join(", ")}`, turnoverBranch: turnoverBranchOf(project) };
    }
  }
  // The KIND is checked before anything is written, and a typo is refused rather than read as `checkout`: the kind
  // decides where the next cut starts, so storing a guess would move a tree nobody asked to move.
  const kindChecked = validateBaseRefKind(baseRefKind);
  if (kindChecked.error) return { status: 400, error: kindChecked.error, turnoverBranch: turnoverBranchOf(project), baseRefKind: baseRefKindOf(project) };
  // A save that names a branch but no kind keeps the kind this project already had: editing the name must not
  // silently reset a "local turnover branch" selection.
  const askedKind = kindChecked.kind === null ? (baseRefKind === undefined ? baseRefKindOf(project) : undefined) : kindChecked.kind;
  const raw = await readPanelConfigFile();
  if (!Array.isArray(raw.projects)) raw.projects = [];
  const at = raw.projects.findIndex((p) => p && p.name === name);
  const existing = at >= 0 ? raw.projects[at] : null;
  // THE EXPECT GUARD, read from the FILE that is about to be written. `expect` names the list the caller planned from;
  // a file that now carries a different list (a save, a prune, another pass) is not the list the plan was made against,
  // so nothing is written and the caller is told both lengths and the first name that moved.
  if (expect !== undefined) {
    const storedList = turnoverBranchesOf(existing);
    const storedSig = turnoverListSignature(storedList);
    const askedSig = String(expect ?? "");
    if (storedSig !== askedSig) {
      const storedNames = storedList.map((row) => String(row.branch || "").trim().toLowerCase());
      const askedNames = askedSig.split("\n").map((row) => String(row).split("|")[0] || "").filter(Boolean);
      const moved = askedNames.find((row, i) => row !== storedNames[i]) || askedNames.find((row) => !storedNames.includes(row)) || "";
      log(
        `project turnover: ${name}: refused the write (the list moved) - planned from ${askedNames.length} entries, the file holds ${storedNames.length}${moved ? `, first difference at ${moved}` : ""}`,
      );
      return {
        status: 409,
        ok: false,
        refused: "the list moved",
        error: `the stored list changed since it was read (planned ${askedNames.length}, stored ${storedNames.length}) - nothing was written`,
        turnoverBranch: turnoverBranchOf(project),
      };
    }
  }
  // The LIST is what every save writes, whichever shape the request used. `projectTurnoverRow` deletes the old single
  // key on an array write, so a row an older build stored with `turnoverBranch` loses it the first time it is saved
  // here - the file never carries two answers to one question.
  //
  // A SAVE THAT DOES NOT MENTION A RELEASE STAMP KEEPS IT (queue row 1390). The bar's save posts a branch and its key,
  // and a page loaded before these fields existed posts nothing else: without this carry-over one press of save would
  // turn a released name back into a lost tip and the stamp would have to be earned again from the host. The stored
  // answer is read from the FILE being written, never from the live registry, so what survives is what is on disk.
  if (Array.isArray(entries) && existing) {
    const stored = new Map(turnoverBranchesOf(existing).map((row) => [String(row.branch).toLowerCase(), row]));
    entries = entries.map((row) => {
      const prior = stored.get(String(row.branch).toLowerCase());
      const keepRelease = !row.releasedAt && !row.releasedPr && prior && (prior.releasedAt || prior.releasedPr) ? releasedFields(prior) : {};
      // ...and the TREE-release record on the same rule (queue row 1478): a save from a page that never heard of it must
      // not turn a released container back into one that was never started.
      const keepTree = !row.treeReleasedAt && !row.treeReleasedSha && prior && (prior.treeReleasedAt || prior.treeReleasedSha) ? treeReleasedFields(prior) : {};
      return Object.keys(keepRelease).length || Object.keys(keepTree).length ? { ...row, ...keepRelease, ...keepTree } : row;
    });
  }
  const entry = projectTurnoverRow(existing, name, entries, askedKind, { policy });
  if (at >= 0) raw.projects[at] = entry;
  else raw.projects.push(entry);
  try {
    await writeConfigAtomic(`${JSON.stringify(raw, null, 2)}\n`);
  } catch (e) {
    return { status: 500, error: `could not write the turnover branch: ${String((e && e.message) || e)}`, turnoverBranch: turnoverBranchOf(project) };
  }
  if (!Array.isArray(config.projects)) config.projects = [];
  let live = config.projects.find((p) => p && p.name === name) || null;
  if (!live) {
    live = { name };
    config.projects.push(live);
  }
  // The live config mirrors the row exactly: absence is the empty value, and the stored shape is the list alone. The
  // old singular is DELETED even when this save only changed the policy, because the file row no longer carries one.
  if (entries !== undefined) {
    if (Array.isArray(entry.turnoverBranches)) live.turnoverBranches = entry.turnoverBranches;
    else delete live.turnoverBranches;
    delete live.turnoverBranch;
  }
  if (policy !== undefined) {
    if (entry.turnoverPolicy) live.turnoverPolicy = entry.turnoverPolicy;
    else delete live.turnoverPolicy;
  }
  if (entry.baseRefKind) live.baseRefKind = entry.baseRefKind;
  else delete live.baseRefKind;
  const branches = turnoverBranchesOf(entry);
  const branch = branches[0]?.branch || "";
  const chosenPolicy = turnoverPolicyOf(entry);
  const kind = baseRefKindOf({ turnoverBranch: branch, baseRefKind: entry.baseRefKind });
  project.turnoverBranches = branches;
  // The board record's `turnoverBranch` is the FIRST-ENTRY MIRROR, derived here and in lib/projects.js, not a second
  // stored fact: the wire answer and the snapshot's older readers (tools/verify-turnover-policy.mjs, scripts written
  // before the list) read it. It cannot disagree with the list because every writer recomputes it from the list.
  project.turnoverBranch = branch;
  project.turnoverPolicy = chosenPolicy;
  project.baseRefKind = kind;
  store.patchProject(name, { turnoverBranch: branch, turnoverBranches: branches, turnoverPolicy: chosenPolicy, baseRefKind: entry.baseRefKind || null });
  // THE CHIP IS DRAWN FROM THE SNAPSHOT, so this save drops the board's text the way every other drawn settings save
  // does (routes/settings.js). Without it /api/state answers the pre-save text until the refresh floor's next tick -
  // three seconds idle, TEN while a full scan is walking - so the header chip shows the branch the reader just
  // replaced, which is the lie this test pins (the save is supposed to reach the snapshot, not wait for discovery).
  dropBoardText();
  log(`project turnover: ${name} -> ${branches.length ? branches.map((b) => b.branch).join(", ") : "(none)"} [${chosenPolicy}] (by ${by})`);
  const note = kind === LOCAL_TURNOVER_KIND
    ? `${name}: ${BASE_REF_KIND_LABELS[LOCAL_TURNOVER_KIND]}`
    : branches.length === 0
      ? `${name}: no turnover branch`
      : branches.length === 1
        ? `${name}: turnover branch ${branch}`
        : `${name}: ${branches.length} turnover branches (${branches.map((b) => b.branch).join(", ")})`;
  return { ok: true, project: name, turnoverBranch: branch, turnoverBranches: branches, turnoverPolicy: chosenPolicy, baseRefKind: kind, note };
}

// THE BOARD'S ANSWER AFTER ANY CLEANUP ACT, whether the chip pressed it or the daily pass did: a removed tree's row is
// dropped and its event broadcast, exactly as POST /api/worktree/delete does for one tree. One function, so the two
// doors cannot drift.
function cleanupAppliedToBoard({ project: projectName, rows }) {
  let dropped = 0;
  for (const row of rows || []) {
    if (row.verdict !== "remove" || row.result?.ok !== true) continue;
    // The path the STORE knows, not a resolved one: rows are keyed by the scanned path with forward slashes.
    scheduler.store.dropRow(projectName, row.path);
    broadcast({ type: "drop", project: projectName, path: row.path });
    dropped += 1;
  }
  if (dropped) broadcastSnapshot();
}

// THE AUTOMATIC CLEANUP'S ADAPTER, for the project pass (lib/scheduler-passes.js `autoCleanupProject`). The scheduler
// owns the once-a-day clock; this function owns the two halves the clock cannot decide: whether the switch is on, and
// what the journal says. With `autoCleanup` off (the default) it reads the plan, journals "would remove N" and touches
// nothing; with it on it applies the SAME plan removals-only, so no branch is merged into a child by a pass nobody
// is watching. Both halves write the one line lib/auto-cleanup.js owns.
function journalAutoCleanup(line) {
  log(line);
  try {
    if (assistant && typeof assistant.journalAdd === "function") assistant.journalAdd("auto-cleanup", null, line);
  } catch {
    /* a journal that cannot be written is not a reason to skip the pass */
  }
}

// THE LEDGER OF TREES A REMOVAL LEFT STANDING (lib/worktree-remove.js `recordLeftover`). A removal that runs out of
// retries writes its path and error here; the boot sweep below is the second attempt that record exists for. It is
// state, beside the panel's other state files, so a restart is what retries it - not a timer nobody watches.
const removalLedgerFile = path.join(config.stateDir, "worktree-removals.json");

// Every removal this panel makes passes the ledger, so a tree that fails on a click, a cleanup or a check agent's
// answer is retried at the next boot without any caller having to remember to record it.
const removeTreeWithLedger = (args = {}) => deleteWorktreeRow({ ...args, leftoversFile: removalLedgerFile });

// A CUT THAT DIED AT ITS CEILING CLEANS UP AFTER ITSELF (queue row 1468). Injected into the job engine for the same
// reason `jobs.naming` below is: lib/jobs.js cannot import the remover, because lib/worktree-remove.js reads
// lib/jobs.js for `isLiveJobStatus`, and the same ledger has to accompany a cleanup that cannot finish so the boot
// sweep (above) tries it again. The child cut imports the same act directly (lib/child-worktree.js) - one function,
// three cut sites, so a starved cut leaves nothing wherever it was cut from.
jobs.discardHalfCut = (args = {}) => discardHalfCutTree({ ...args, leftoversFile: removalLedgerFile, onLog: args.onLog || log });

/**
 * The boot sweep: trees a failed removal left standing are tried again, through the remover and therefore through
 * every guard it holds (the reader's lock, a live agent, the project's own checkout). The branch the same cut made
 * goes with the directory when the ledger says the cut made it and nothing used it (queue row 1483) - a ref still at
 * the cut's start commit, or 0 commits ahead of its base; a branch carrying a commit of its own, or one a registered
 * worktree or a live run holds, is kept. It says in the log what it could not take, with the path, so a boot that
 * still leaves a tree on disk says why.
 */
async function sweepStandingRemovalsAtBoot() {
  const out = await sweepStandingRemovals({
    projects: scheduler.getProjects(),
    jobs,
    locks,
    removeTree: removeTreeWithLedger,
    file: removalLedgerFile,
    onLog: log,
  });
  if (!out.tried) return out;
  const branchesGone = (out.branches || []).filter((b) => b.deleted).length;
  log(
    `worktree removal sweep at boot: ${out.tried} recorded, ${out.removed.length} removed, ` +
      `${out.failed.length} still standing${branchesGone ? `, ${branchesGone} branch${branchesGone === 1 ? "" : "es"} deleted` : ""}` +
      `${out.dropped.length ? `, ${out.dropped.length} dropped` : ""}`,
  );
  for (const f of out.failed) log(`worktree removal sweep at boot: ${f.path} is still standing: ${f.error}`);
  for (const b of (out.branches || []).filter((x) => x.error)) log(`worktree removal sweep at boot: the branch ${b.branch} was kept by git: ${b.error}`);
  return out;
}

/**
 * The orphan sweep at boot: `<project>/.worktrees` diffed against `git worktree list --porcelain`, once, for every
 * project on the board. The ledger sweep above cannot see these - a folder git forgot was never recorded as a failed
 * removal - so this is the only pass that ever looks at them. It says ONE line, with the counts and every directory
 * that still stands, and it never blocks the board: a boot that is still reading git must not wait on a folder a
 * process is holding.
 *
 * `dryRun` is the route's business, not the boot's: a boot pass is the act this row asked for.
 */
async function sweepOrphanWorktreesAtBoot() {
  const out = await sweepOrphanWorktrees({
    projects: scheduler.getProjects(),
    jobs,
    locks,
    removeTree: removeTreeWithLedger,
    leftoversFile: removalLedgerFile,
    onLog: () => {},
    platform: process.env.WTGUI_TEST_PLATFORM || process.platform,
  });
  log(orphanSweepLine(out));
  return out;
}

async function autoCleanupForProject(project) {
  const read = await readCleanup({ project, jobs, locks, ownPath: process.cwd(), queueTasks: cleanupQueueTasks() });
  if (!read.ok) {
    const why = `the plan could not be read: ${read.error}`;
    journalAutoCleanup(`cleanup: ${project.name}: ${why}`);
    return { ok: false, why, plan: null };
  }
  const plan = read.plan;
  if (config.autoCleanup !== true) {
    journalAutoCleanup(autoCleanupLine({ project: project.name, plan, applied: false }));
    return { ok: true, applied: false, wouldRemove: plan.droppable, plan };
  }
  const run = await applyCleanup({
    project,
    plan,
    jobs,
    locks,
    removeTree: removeTreeWithLedger,
    platform: process.env.WTGUI_TEST_PLATFORM || process.platform,
    onLog: log,
    removalsOnly: true,
  });
  journalAutoCleanup(autoCleanupLine({ project: project.name, plan, applied: true, removed: run?.counts?.remove }));
  if (run.ok !== false) {
    try {
      cleanupAppliedToBoard({ project: project.name, rows: run.rows });
    } catch (e) {
      log(`cleanup: the board could not be told about ${project.name}'s automatic pass (${String((e && e.message) || e)})`);
    }
  }
  return { ok: run.ok !== false, applied: true, wouldRemove: plan.droppable, removed: run?.counts?.remove || 0, plan, run };
}

// THE REGISTRY PRUNE'S ADAPTER, for the project pass (lib/scheduler-passes.js `pruneProjectTurnover`): the read and
// the rule live in lib/turnover-prune.js, and this is the one place that knows the WRITER. `setProjectTurnover` is the
// same door a reader's save uses, so the file, the live config, the registry and the store patch move together, and a
// pruned list cannot be the file's copy disagreeing with the snapshot's. Each drop is journalled for the reader (the
// panel's log and the assistant's journal), never for a write that refused - pruneProjectTurnover orders the two.
// A PROJECT'S REFS, READ ONCE AND SHARED (queue row 1217). The prune needs heads and remote branch names; the check
// needs those AND each ref's sha. They run in one project pass, so one `for-each-ref` answers both. The cache is short
// (TURNOVER_REF_CACHE_MS) because the check is what stops the board offering a branch that was deleted a moment ago:
// the row's live case measured a dead turnover advertised for the four minutes between the deletion and the prune's
// 300s clock. A failed read is cached too, so a slow or broken repository is not hit once per pass, and every caller
// treats it as "do not change anything" (fail closed).
const TURNOVER_REF_CACHE_MS = 30_000;
const turnoverRefReads = new Map(); // project name -> { at, path, out }
async function turnoverRefsFor(project, { maxAgeMs = TURNOVER_REF_CACHE_MS } = {}) {
  const name = String(project?.name || "").trim();
  const path = String(project?.path || "").trim();
  if (!name || !path) return { ok: false, why: "the project has no path on this machine" };
  const now = Date.now();
  const cached = turnoverRefReads.get(name);
  if (cached && cached.path === path && now - cached.at < maxAgeMs) return cached.out;
  const read = await readTurnoverRefs(project, { git: gitIn });
  // WHICH BRANCHES HAVE A WORKTREE (queue row 1478). A resolving name is a branch; a CONTAINER is a branch with a tree.
  // The ledger used to answer "live" from the ref list alone, so a released container - its tree removed, its branch
  // left standing - read live for ever on a row with nothing to press. This is the fact that separates the two, read
  // from git's own registry in one process per project (cached with the refs, so the check and the prune share it).
  // A read that fails attaches NOTHING (`trees: null`): the resolver then answers every resolving entry `live`, which
  // is the old answer and never a false "released".
  let trees = null;
  if (read && read.ok === true) {
    const listed = await worktreeList(path).catch(() => null);
    if (Array.isArray(listed)) trees = listed.map((w) => String(w?.branch || "").trim()).filter(Boolean);
  }
  const out = { ...read, trees };
  turnoverRefReads.set(name, { at: now, path, out });
  return out;
}

// A PROJECT'S PULL REQUESTS, FLATTENED out of the panel's own cached index, for the release stamp (queue row 1390).
// `prIndex` is the list the PR cell already reads (`gh pr list --state all`, or the host's REST list), memoised for
// `prCacheSeconds`, so this costs a second read of an answer the board already has rather than a read of its own. The
// map it returns is keyed by head ref and by tag, and one pull request is in both, so the flatten dedupes by number.
// A read that fails answers `ok: false` with its reason: the caller stamps nothing, which is the fail-closed direction.
//
// THE CONFIG IS THE PANEL'S OWN, and it is named `config`: the cache TTL is read from the module's live config
// (server.js, the one `/api/reload` reassigns and the one the Scheduler is built over), because that is where
// `prCacheSeconds` lives and because the PR cell and this read must share one TTL. The name `cfg` does not exist at
// this scope - it is a local of `loadConfig` - and an undeclared identifier THROWS even behind `?.`, so the read
// answered `cfg is not defined` on every call and `releaseStampsFor` below it could never run. `hosts` is the module's
// own already; only the config was unbound. 300 is the same default the Scheduler carries, so a config that names no
// TTL reads the index on the same clock the cell does.
async function mergedPrRecordsFor(project) {
  try {
    const index = await prIndex(project, Number(config?.prCacheSeconds) || 300, hosts);
    const seen = new Set();
    const prs = [];
    for (const list of index?.byRef instanceof Map ? index.byRef.values() : []) {
      for (const pr of Array.isArray(list) ? list : []) {
        const key = String(pr?.number ?? "").trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        prs.push(pr);
      }
    }
    // AN EMPTY INDEX IS NOT AN ANSWER (queue row 1465). `prIndex` answers an empty list for three different states - a
    // project with no host mapping, a host held in backoff, and a read that failed and was swallowed - and an empty
    // list can never prove a landing. Read as "nothing qualified", it is how the release stamp went unwritten while
    // the pure rule stamped 173 of this project's 192 absent names from the same pull-request list: the pass computed
    // the answer and dropped it, and an empty index (a 502 at 02:18 put the host in backoff) was indistinguishable
    // from a repository with no merges. So an empty list is reported as no answer, which is the fail-closed direction.
    if (!prs.length) {
      return {
        ok: false,
        prs: [],
        why: "the pull-request list answered empty - an empty list cannot prove a landing (an unmapped host, a host in backoff and a failed read all look the same from here)",
      };
    }
    return { ok: true, prs };
  } catch (error) {
    return { ok: false, prs: [], why: `the pull-request list could not be read (${String((error && error.message) || error)})` };
  }
}

// THE LANDING PROOFS AND THE DEPENDANTS GATE ARE THEIR OWN MODULES, so the check and the dry-run tool read ONE rule:
// lib/turnover-proofs.js for the two git tiers (an injected git reader, a cache keyed by main's sha, a cap on the
// content proofs) and lib/turnover-retire.js `turnoverDependants` for the books. What stays here is the wiring: the
// panel's git reader, the panel's books, and the project's main.
function turnoverDependantsFor(project) {
  const name = String(project?.name || "").trim();
  const prefix = String(project?.path || "").trim().toLowerCase().replace(/\u005c/g, "/");
  const parentsRows = (() => {
    try {
      return parents?.rowsFor?.(name) || [];
    } catch {
      return [];
    }
  })();
  const treeParents = (() => {
    try {
      const rows = [];
      for (const rec of jobs?.treeParents?.values?.() || []) {
        const tree = String(rec?.tree || "").trim().toLowerCase().replace(/\u005c/g, "/");
        if (prefix && tree && !tree.startsWith(prefix)) continue;
        rows.push(rec);
      }
      return rows;
    } catch {
      return [];
    }
  })();
  const rows = (() => {
    try {
      return store?.rowsFor?.(name) || [];
    } catch {
      return [];
    }
  })();
  return turnoverDependants({ parents: parentsRows, treeParents, rows });
}

// THE CHECK ITSELF: what every turnover entry the project names resolves to RIGHT NOW, stamped onto the board record
// where `/api/state` reads it (`project.turnoverRef`) and where `jobs.turnoverBranchFor` asks before a cut.
//
// The stamp is `{ checkedAt, byBranch: { <lower configured name>: { state, branch, sha, at, tree, ... } }, absent,
// released, noTree, renamed }`, the resolver's own answer. `byBranch` is keyed by the name the LIST carries, so the
// presentation can annotate each raw entry without a second git read; a renamed entry is keyed under both its old and its
// new name. `noTree` holds the containers whose branch resolves with NO worktree standing on it (queue row 1478).
//
// A RENAME IS FOLLOWED IN THE REGISTRY TOO: the entry is rewritten to the branch that now holds the recorded commit, so
// the settings row and the next cut read the live name without depending on this stamp. That is a config write, not a
// branch operation - no ref is renamed, created or deleted here.
//
// A READ THAT FAILED CHANGES NOTHING: the previous stamp stays (an unreadable repository is not evidence of death), and
// the caller's next pass asks again.
//
// THE STAMP IS ON THE BOARD, SO THE TEXT THAT DESCRIBES THE BOARD GOES WITH IT (queue row 1563). `store.patchProject`
// emits a project event and `broadcast` invalidates the snapshot generation for it, but an invalidation only says "a
// rebuild is due": `/api/state` answers the last text this process built (`snapshotText`), and that text is replaced on
// the refresh FLOOR - 3000 ms while the panel is idle, 10000 ms while a full scan holds the loop
// (`SNAPSHOT_REFRESH_FLOOR_MS` / `SNAPSHOT_REFRESH_FLOOR_PASS_MS`). Measured on a fixture board of eight projects
// (docs/reports/turnover-stamp-board-lag-2026-12-28.html): 18 stamp writes over 55 s, median 6.3 s and max 8.8 s
// behind, with 56 consecutive `/api/state` answers still carrying the previous stamp while the store held the new one.
//
// So the write drops the board text the way every other write that moves a drawn value does (`dropBoardText`), and the
// commit at the end of this turn builds the board the stamp is on: the next read answers it. The two field writes are
// unchanged and in their own order, so a store that refuses the patch leaves exactly the answer it left before - no
// stamp claimed, the caller's own catch, the next pass asks again.
function writeTurnoverStamp(name, project, stamp) {
  project.turnoverRef = stamp;
  store.patchProject(name, { turnoverRef: stamp });
  dropBoardText();
}
async function checkTurnoverRefs(project) {
  const name = String(project?.name || "").trim();
  if (!name) return { ok: false, why: "no project was named" };
  const entries = turnoverBranchesOf(project);
  // THE NO-TREE SPLIT IS READ FOR EVERY PROJECT, entries or none (queue row 1783). The card's chip prints how many
  // local heads have no worktree, and this pass already holds both halves of that question - `readTurnoverRefs` lists
  // every `refs/heads` entry and `turnoverRefsFor` lists the branch of every worktree - so the split costs no git read
  // of its own and is derived by the same function the sweep's COUNTS block prints from
  // (public/core/no-tree-count.js `splitOf`, through lib/turnover-prune.js). A project that names no turnover branch
  // still gets one: its treeless branches are still branches the sweep exists for, and a chip that counted only the
  // turnover names is the "41 beside 63" this row was filed for.
  const refs = await turnoverRefsFor(project);
  if (refs.ok !== true) return { ok: false, why: refs.why };
  const at = new Date().toISOString();
  const prior = project && typeof project.turnoverRef === "object" && project.turnoverRef ? project.turnoverRef : null;
  // A WORKTREE LIST THAT DID NOT READ ANSWERS NOTHING (fail closed): every head would count as treeless, which is the
  // biggest possible lie about this number. The previous split is carried instead, and the next pass asks again.
  const split = Array.isArray(refs.trees) ? noTreeSplit({ heads: refs.heads, trees: refs.trees, at }) : prior?.split || null;
  if (!entries.length) {
    const stamp = { checkedAt: at, byBranch: {}, absent: [], renamed: [], ...(split ? { split } : {}) };
    writeTurnoverStamp(name, project, stamp);
    return { ok: true, stamp, absent: [], renamed: [] };
  }
  const tips = turnoverTips.get(name);
  // THE REFLOG ASKS FOR THE RENAMES THE SHA CANNOT NAME. A recorded tip shared by several branches (the normal shape of
  // a fresh repository, where every branch starts at one commit) is not evidence of which one the old name became, and
  // guessing there would attach a feature to the wrong branch. Git's own `Branch: renamed ...` line is, so it is read
  // for those candidates only; a candidate set of one is unambiguous and costs no reflog read at all.
  const confirmed = {};
  for (const entry of entries) {
    const lower = String(entry.branch || "").trim().toLowerCase();
    const tipSha = String(tips[lower]?.sha || "").trim().toLowerCase();
    if (!lower || !tipSha || refs.shas?.[lower]) continue;
    const carriers = Object.keys(refs.shas || {}).filter((branch) => branch !== lower && refs.shas[branch] === tipSha);
    if (carriers.length === 1) continue;
    const found = await reflogRename({ git: gitIn, repo: project.path, from: entry.branch, branches: carriers });
    if (found) confirmed[lower] = found;
  }
  const resolution = resolveTurnoverRefs({
    entries,
    heads: refs.heads,
    remoteBranches: refs.remoteBranches,
    shas: refs.shas,
    tips,
    confirmed,
    trees: refs.trees,
    at,
  });
  // THE TIP IS RECORDED BEFORE THE RENAME WRITE: the book is what a LATER read needs to follow the same branch again if
  // the config write is lost or a second rename happens.
  turnoverTips.remember(name, resolution.tips);
  // THE RELEASE STAMP (queue row 1390). An absent entry whose pull request reads MERGED at the tip the panel recorded is
  // not a name that vanished: it LANDED, and the merge took its head branch with it. So the entry is marked with the
  // pull request's number and merge instant and stays in the list - the name is the parent record that hangs child
  // trees under their container - and the bar stops explaining a lost tip for it.
  //
  // WHERE THE RECORD COMES FROM: the panel's own pull-request index (lib/project.js `prIndex`, the same cached list the
  // PR cell reads), never a tree's landing run. That is what makes the stamp independent of WHICH tree landed: a
  // landing in another worktree, by another assistant, needs nothing from this one.
  //
  // THE READ IS GATED: a project with no unreleased dead name asks for nothing, and the answer is cached for
  // `prCacheSeconds`, so the ordinary pass - where every name resolves - pays no network at all.
  const unreleased = resolution.absent.filter((row) => !row.releasedAt && !row.releasedPr);
  let releaseStamps = [];
  let notStamped = [];
  if (unreleased.length) {
    const prs = await mergedPrRecordsFor(project);
    if (prs.ok) {
      const answer = releaseStampsFor({ absent: unreleased, prs: prs.prs, at });
      releaseStamps = answer.stamps;
      notStamped = answer.skipped;
    } else {
      notStamped = unreleased.map((row) => ({ branch: row.branch, why: prs.why }));
    }
  }
  // THE FIRST-ABSENCE CLOCK (queue row 1465), written into the tips book BEFORE the plan reads it: a name this pass finds
  // gone for the first time starts its window now, and a name that resolves again clears its window. It is a FILE, not a
  // field in memory, because a restart must not restart a thirty-day clock (this panel restarted four times in an hour
  // while the reports were being written).
  const absenceClocks = turnoverTips.noteAbsence(name, { absent: resolution.absent.map((row) => row.branch), at });
  // ONE WRITE FOR EVERY KIND OF FOLLOWING: a rename moves the name, a release marks it, a retirement removes it, and a
  // pass that does none of the three writes nothing at all. Every other field on an entry is carried through untouched.
  const renamedTo = new Map(resolution.renamed.map((row) => [String(row.from).toLowerCase(), String(row.to)]));
  const marked = withReleaseStamps({ entries, stamps: releaseStamps });
  // A CONTAINER'S TREE LEFT AND ITS BRANCH STOOD (queue row 1478). The state is what the resolver just measured, and this
  // is the RECORD of how the name got there: an entry the previous stamp said was `live` - a worktree stood on it - and
  // that this read finds with no worktree is a released container, so its tip and the instant are written onto the entry
  // (`treeReleasedAt`/`treeReleasedSha`). The transition test is what keeps the record honest: a container that has never
  // had a tree gets no record (its row says "never started"), and an entry whose stamp was lost is not claimed as a
  // release this panel never saw.
  const priorState = (name) => String(prior?.byBranch?.[String(name || "").toLowerCase()]?.state || "");
  const treeTransitions = [];
  for (const row of resolution.noTree) {
    const name = String(row?.branch ?? "").trim().toLowerCase();
    if (!name) continue;
    if (priorState(name) !== "live") continue;
    treeTransitions.push({ branch: row.branch, sha: row.sha || "", at });
  }
  const treeMarked = withTreeReleaseRecords({ entries: marked.entries, records: treeTransitions });
  const stampedList = treeMarked.entries.map((entry) => {
    const to = renamedTo.get(String(entry.branch).toLowerCase());
    return to ? { ...entry, branch: to } : entry;
  });
  // THE RETIREMENT PLAN (queue row 1465). The pure rule is handed every fact this pass already holds - the list as it
  // would be written, the resolver's absent AND released records (a released name is absent from git as well), the
  // stamps, the tips book's first-absence clock and the books that say what still hangs under a name - and it answers
  // which names have PROVED their tip landed and whose window has closed. The proofs it cannot read for free (the tip on
  // main, the tip's content on main) are asked for only for the names whose clock has closed, so a steady pass pays no
  // git read for this at all.
  const tipsForPlan = turnoverTips.get(name);
  const proofReading = await turnoverLandingProofs(project, {
    absent: [...resolution.absent, ...resolution.released],
    tips: tipsForPlan,
    now: at,
  });
  const plan = planTurnoverRetirement({
    entries: stampedList,
    absent: [...resolution.absent, ...resolution.released],
    offered: resolution.offered,
    tips: tipsForPlan,
    proofs: proofReading.proofs,
    dependants: turnoverDependantsFor(project),
    now: at,
  });
  const next = withoutTurnoverBranches(stampedList, plan.retired.map((row) => row.branch));
  let renamedWritten = 0;
  let retiredWritten = 0;
  let treeWritten = 0;
  if (resolution.renamed.length || marked.applied || treeMarked.applied || plan.retired.length) {
    const written = await setProjectTurnover(name, next, {
      by: "the panel (the turnover branch was renamed, released or retired, or its container's tree was released)",
      // THE GUARD: the list this plan was made from, so a reader's save that landed mid-pass is not overwritten.
      expect: turnoverListSignature(entries),
    });
    if (written && written.ok) {
      renamedWritten = resolution.renamed.length;
      retiredWritten = plan.retired.length;
      treeWritten = treeMarked.applied;
    } else {
      log(`turnover ref: ${name}: could not write the ref answer (${String(written?.error || "the write did not answer ok")})`);
    }
  }
  const stamp = {
    checkedAt: at,
    byBranch: resolution.byBranch,
    absent: resolution.absent,
    released: resolution.released,
    // THE CONTAINERS WITH NO WORKTREE, written rather than inferred (queue row 1478): each one's tip, the instant the
    // panel answered it, and the release record the entry carries. The board reads this to draw a no-tree container's
    // own chip and its own words; `released` above stays what it always was - a branch that LANDED.
    noTree: resolution.noTree,
    renamed: resolution.renamed,
    // THE BROADER HALF BESIDE THE NARROW ONE (queue row 1783): `noTree` above is the turnover containers the chart draws
    // (the chip's OLD 41), and `split` is every local head with no worktree (the sweep's 63). Both come from the one
    // function in public/core/no-tree-count.js, so the card can print either with words that name its set - and prints
    // the broad one first, because that is the number the sweep acts on.
    ...(split ? { split } : {}),
    // WHAT THE PLAN DID, for the wire, the report and the next pass's transition test. Bounded: only the names this pass
    // retired, which is empty in the steady state.
    retired: retiredWritten ? plan.retired.map((row) => ({ branch: row.branch, key: row.key || null, proof: row.proof, pr: row.releasedPr || 0, at: row.clockAt })) : [],
    waiting: plan.waiting.length,
    notStamped: notStamped.length,
    clocks: absenceClocks,
  };
  writeTurnoverStamp(name, project, stamp);
  // THE TRANSITION IS THE NEWS, not the state: a check every 30 seconds that sees the same absent branch must not write
  // a line every 30 seconds. Every other surface reads the stamp; this is the reader's log.
  const before = (branch) => prior?.byBranch?.[String(branch).toLowerCase()]?.state || null;
  for (const row of resolution.renamed) {
    if (renamedWritten) log(`turnover ref: ${name}: ${row.from} was renamed - following it to ${row.to} (recorded tip ${shortSha(row.sha)})`);
  }
  for (const row of treeTransitions) {
    if (treeWritten) log(`turnover ref: ${name}: ${turnoverNoTreeLine({ ...row, treeReleasedAt: row.at, treeReleasedSha: row.sha })}`);
  }
  for (const row of releaseStamps) {
    if (before(row.branch) !== "released") log(`turnover ref: ${name}: ${turnoverReleaseLine(row)}`);
  }
  for (const row of resolution.absent) {
    if (before(row.branch) !== "absent") log(`turnover ref: ${name}: ${turnoverAbsenceLine(row)}`);
  }
  // A RETIRED NAME LEAVES ONE LOG LINE AND ONE JOURNAL LINE, and only after the write answered ok: a planned name a
  // refused write left in place is not retired, and saying so would be the lie this whole row is about.
  for (const row of retiredWritten ? plan.retired : []) {
    const line = turnoverRetirementLine(row, { project: name });
    log(line);
    try {
      if (assistant && typeof assistant.journalAdd === "function") assistant.journalAdd("turnover-retire", null, line);
    } catch {
      /* a journal that cannot be written is not a reason to keep a retired name */
    }
  }
  if (retiredWritten) {
    const kept = plan.classes.live + plan.kept.length;
    log(
      `turnover registry: ${name}: retired ${retiredWritten}, kept ${kept} (${plan.classes.live} live, ${plan.kept.length} without a landing record)${
        plan.waiting.length ? `, ${plan.waiting.length} waiting on the ${TURNOVER_RETIRE_WINDOW_DAYS}-day window` : ""
      }`,
    );
  }
  // THE REASON A STAMP WAS NOT WRITTEN IS ON THE BOARD (queue row 1465's first defect). `notStamped` was computed and
  // thrown away, so a pass whose pull-request read answered nothing looked exactly like a pass where nothing qualified,
  // and the 19 names whose recorded tip is not any merged head were never named anywhere. Said once, on the transition -
  // a pass that keeps failing does not repeat the sentence every twenty minutes.
  if (notStamped.length && prior?.notStamped !== notStamped.length) {
    log(
      `turnover ref: ${name}: ${notStamped.length} absent name${notStamped.length === 1 ? "" : "s"} earned no release stamp - ${
        notStamped[0]?.why || "no reason recorded"
      }${notStamped.length > 1 ? ` (and ${notStamped.length - 1} more)` : ""}`,
    );
  }
  return {
    ok: true,
    stamp,
    absent: resolution.absent,
    released: resolution.released,
    noTree: resolution.noTree,
    treeReleased: treeTransitions,
    notStamped,
    stamps: releaseStamps,
    renamed: resolution.renamed,
    plan,
    retired: plan.retired,
    waiting: plan.waiting,
  };
}

// THE ONE ACT A NO-TREE CONTAINER'S ROW OFFERS THAT CHANGES A REF (queue row 1478): delete its branch, and only when the
// branch is PROVED spent. The gate is lib/turnover-branch-delete.js; this is the wiring - the project record, the
// worktrees standing on the branch (git's own list, never a row's word), the panel's pull-request index, and the one
// writer that owns config.json, the registry and the store patch. A refusal is handed back verbatim: the row's banner
// prints the proof it measured or the reason it could not.
//
// THE REGISTRY WRITE COMES AFTER THE REF IS GONE. A failed `git branch -D` leaves the entry in place and says so, because
// a registry that forgot a branch git still holds is the shape of a name nobody can find again. The entry is dropped by
// name (a delete is the reader's explicit act, not the absence rule's inference), the tip book keeps its record, and the
// ref check runs once more so the chip and the rows move on the same press.
async function deleteTurnoverBranchFor({ project = "", branch = "", by = "the turnover row" } = {}) {
  const wanted = String(branch || "").trim();
  const found = (registry.projects || []).find((p) => p && p.name === project) || null;
  if (!found) return { ok: false, gate: "project", error: `unknown project: ${project}` };
  const entries = turnoverBranchesOf(found);
  const entry = entries.find((e) => String(e.branch || "").trim().toLowerCase() === wanted.toLowerCase()) || null;
  if (!entry) {
    return {
      ok: false,
      gate: "branch",
      error: `${wanted} is not one of ${project}'s turnover branches - only a container's own branch is deleted from its row`,
    };
  }
  const standing = (await worktreeList(found.path).catch(() => []))
    .filter((w) => String(w?.branch || "").trim().toLowerCase() === wanted.toLowerCase())
    .map((w) => String(w?.path || "").trim())
    .filter(Boolean);
  const prRead = await mergedPrRecordsFor(found);
  const out = await deleteTurnoverBranch({
    project: found,
    branch: entry.branch,
    git: gitIn,
    prs: prRead.ok ? prRead.prs : [],
    trees: standing,
    log: (line) => log(`turnover delete: ${line}`),
  });
  if (!out.ok) {
    // A pull-request read that FAILED is part of the sentence: "no merged pull request names it" is true of the data
    // this pass held, and the reader has to know that tier was unavailable rather than empty.
    const why = prRead.ok ? out.error : `${out.error}; and the pull-request list could not be read (${prRead.why})`;
    return { ...out, error: why };
  }
  const kept = entries.filter((e) => String(e.branch || "").trim().toLowerCase() !== wanted.toLowerCase());
  const written = await setProjectTurnover(project, kept, { by: `the turnover row (${by})` });
  if (written && written.error) {
    return { ...out, ok: false, gate: "registry", error: `${entry.branch} was deleted, but the registry could not be written - ${written.error}` };
  }
  const line = `turnover registry: deleted ${entry.branch} of ${project} - ${out.proof?.why || "proved spent"}${entry.key ? ` (key ${entry.key})` : ""}`;
  log(line);
  try {
    if (assistant && typeof assistant.journalAdd === "function") assistant.journalAdd("turnover-delete", null, line);
  } catch {
    /* a journal that cannot be written is not a reason to keep a spent branch in the list */
  }
  // The next read draws the truth from git; this makes the press visible at once rather than one pass later.
  await checkTurnoverRefs(found).catch(() => null);
  return { ...out, registryDropped: true, kept: kept.length };
}

async function pruneTurnoverForProject(project) {
  // ONE REF READ for the prune and the check that follows it. A read that failed is handed on as it is: the prune must
  // prune NOTHING from it (fail closed), and passing it avoids a second spawn against the same broken repository.
  const refs = await turnoverRefsFor(project);
  const out = await pruneProjectTurnover({
    project,
    git: gitIn,
    refs,
    recorded: turnoverTips.names(project.name),
    save: (kept) => setProjectTurnover(project.name, kept, { by: "the panel's turnover prune" }),
    journal: (line) => {
      log(line);
      try {
        if (assistant && typeof assistant.journalAdd === "function") assistant.journalAdd("turnover-prune", null, line);
      } catch {
        /* a journal that cannot be written is not a reason to keep a dead branch name */
      }
    },
  });
  if (out && out.ok && out.dropped?.length) {
    log(`turnover registry: pruned ${out.dropped.length} dead entr${out.dropped.length === 1 ? "y" : "ies"} from ${project.name}`);
  }
  // THE CONTAINER FACTS THE CHART FOLDS ON (queue row 1175). The prune already read the two ref lists, so this costs
  // no second `for-each-ref`; the display facts (ahead, last commit, byte-identity) are read for the branches the
  // shared rule calls orphans and nobody else, capped. NOTHING IS DROPPED HERE: the registry keeps a remote-only
  // branch exactly as it did, and the chart is what stops drawing it as a container in use.
  if (out && out.ok) await stampTurnoverContainers(project, out);
  return out;
}

// STAMP ONE PROJECT'S CONTAINER FACTS onto its board record, where the page reads them (`project.turnoverContainers`).
//
// The four keep-reasons and the one fold reason are public/core/orphan-containers.js `containerFate`, read through
// lib/turnover-prune.js - the same function the page calls, so the group the reader sees and the registry the prune
// keeps cannot disagree. A project with no turnover branch stamps nothing and costs nothing. A read that failed
// stamps nothing either: an absent stamp reads as "keep every row", which is the fail-closed direction.
async function stampTurnoverContainers(project, out) {
  const refs = out?.refs || null;
  if (!refs) return null;
  const entries = Array.isArray(out.kept) && out.kept.length ? out.kept : turnoverBranchesOf(project);
  if (!entries.length) {
    store.patchProject(project.name, { turnoverContainers: [] });
    return [];
  }
  const rows = store.rowsFor(project.name) || [];
  const byBranch = new Map();
  for (const row of rows) {
    const branch = String(row?.branch || "").trim().toLowerCase();
    if (!branch) continue;
    const list = byBranch.get(branch) || [];
    list.push(String(row.path || ""));
    byBranch.set(branch, list);
  }
  const liveTrees = (jobs.list() || [])
    .filter((j) => j && isLiveJobStatus(j.status))
    .map((j) => jobTreePath(j))
    .filter(Boolean);
  const dirtyTrees = rows.filter((r) => r && (r.dirty || r.untracked)).map((r) => String(r.path || ""));
  const facts = entries.map((entry) =>
    containerFactsFrom(entry, {
      heads: refs.heads,
      remoteBranches: refs.remoteBranches,
      trees: byBranch.get(String(entry.branch || "").trim().toLowerCase()) || [],
      liveTrees,
      dirtyTrees,
    }),
  );
  // The base the ahead count is against: the project's own main on its remote when that ref is here, else main.
  const mainName = String(project.mainBranch || "main").trim() || "main";
  let base = "";
  for (const candidate of [`origin/${mainName}`, mainName, "main", "master"]) {
    const seen = await gitIn(project.path, ["rev-parse", "--verify", "--quiet", candidate], 15000);
    if (seen && seen.ok === true && String(seen.out || "").trim()) {
      base = candidate;
      break;
    }
  }
  if (base) await readContainerLosses({ project, facts, git: gitIn, base, limit: 40 });
  const orphans = orphanTurnoverEntries(facts);
  store.patchProject(project.name, { turnoverContainers: facts });
  if (orphans.length) {
    log(`turnover containers: ${project.name} folds ${orphans.length} orphan branch${orphans.length === 1 ? "" : "es"} (${orphans.map((o) => o.branch).join(", ")})`);
  }
  return facts;
}

// ONE FEATURE'S TURNOVER BRANCH, joined to the project's list by a cut that just made it. This is the record the NEXT
// cut reads: `planTurnoverCut` reuses it for the same task or initiative key, so `one-per-feature` answers with the
// branch the feature already has and two cuts for one feature cannot make two containers. The save goes through
// `setProjectTurnover`, the one writer, so the file, the live config, the registry and the snapshot all move together.
async function rememberTurnoverBranch(name, branch, key = "") {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project || !branch) return { status: 404, error: `unknown project or no branch: ${name || "(none)"} ${branch || ""}`.trim() };
  const list = turnoverBranchesOf(project).map((entry) => (entry.key ? { branch: entry.branch, key: entry.key } : { branch: entry.branch }));
  if (list.some((entry) => String(entry.branch || entry).toLowerCase() === String(branch).toLowerCase())) return { ok: true, unchanged: true };
  list.push(key ? { branch, key } : { branch });
  return setProjectTurnover(name, list, { by: `the cut (the feature's turnover tree ${branch})` });
}

// "Always allow" in the permission box is the same fact as the two controls saying allow-all for the project that
// asked. It writes that project's own answer, not a global one: a grant the reader gave about one tree must not
// open every other checkout on the board. Under a repo force-override the write is stored and REPORTED as not in
// force, so the box cannot claim a grant the resolver will ignore.
async function grantPushControls(request, { by = "reader" } = {}) {
  const name = String(request?.project || "").trim();
  if (!name) {
    return { ok: true, note: "no project named by the request — nothing but the tree's own grant was recorded" };
  }
  const out = await setProjectPushSetting(name, { newBranches: "allow-all", existingBranches: "allow-all" }, { by });
  if (out.error) return { error: out.error };
  return { ok: true, forced: Boolean(out.resolved?.forced), repo: out.resolved?.repo || null };
}

// What the page draws: the four values and their labels, each repository section with its defaults and its
// force-override, and every project's RESOLVED pair. The page never re-derives precedence — a card that decided for
// itself could disagree with the guard that refuses the push.
function pushPermissionsOut() {
  const projects = registry?.projects || [];
  const fallback = legacyDefaults(config);
  const repos = Object.fromEntries(
    PUSH_REPOS.map((r) => {
      const rec = config.pushPermissions?.repos?.[r.key] || {};
      return [
        r.key,
        {
          key: r.key,
          label: r.label,
          newBranches: pushChoiceFrom(rec.newBranches, fallback.newBranches),
          existingBranches: pushChoiceFrom(rec.existingBranches, fallback.existingBranches),
          stated: rec.newBranches !== undefined || rec.existingBranches !== undefined,
          force: rec.force === true,
          projects: projects.filter((p) => repoKeyForProject(p) === r.key).map((p) => p.name).sort((a, b) => a.localeCompare(b)),
        },
      ];
    }),
  );
  return {
    choices: PUSH_CHOICES,
    labels: PUSH_CHOICE_LABELS,
    defaultChoice: DEFAULT_PUSH_CHOICE,
    defaults: fallback,
    repos,
    projects: Object.fromEntries(
      projects.map((p) => {
        const r = resolvePushPermissions(p, config);
        return [
          p.name,
          {
            repo: r.repo,
            repoLabel: r.repoLabel,
            newBranches: r.newBranches,
            existingBranches: r.existingBranches,
            newSource: r.newSource,
            existingSource: r.existingSource,
            forced: r.forced,
            repoNewBranches: r.repoNewBranches,
            repoExistingBranches: r.repoExistingBranches,
            projectNewBranches: r.projectNewBranches,
            projectExistingBranches: r.projectExistingBranches,
          },
        ];
      }),
    ),
  };
}

const remoteWrites = new RemoteWrites({
  getPolicy: () => config.remoteBranchPolicy,
  onEvent: broadcast,
  onLog: log,
  timeoutSeconds: config.remoteWriteSeconds,
  // "Always allow" in the box is the project's own controls saying allow-all (see `grantPushControls`). It used to
  // write a GLOBAL policy, which meant one reader's grant about one tree opened every other checkout on the board.
  onPolicy: (policy, { by, request }) => grantPushControls(request, { by }),
  // A grant reaches the guard's own files too, so a tree the reader allowed does not have to reach the panel to
  // find that out — and a tree started to land keeps its permission across a panel restart.
  onGrant: () => void refreshGuards(),
  // THE PERMISSION HISTORY, written from the one place that knows an ask, its answer and its expiry. The header's
  // Permissions button counts what this store holds, so a card this box parked - a push from a research or
  // implementation tree, a new turnover branch, a merge, an initiative move - is a permission the reader can find
  // afterwards instead of a box that vanished when it was answered.
  onRecord: ({ type, request, choice = "", by = "", why = "" } = {}) => {
    if (!request?.id) return;
    if (type === "ask") {
      permissionsHistory.ask({
        requestId: request.id,
        command: request.command,
        choices: request.allowed,
        timeoutSeconds: request.timeoutSeconds,
        deadline: request.deadline,
        receivedAt: request.at,
        surface: "permission card",
        project: request.project,
        tree: request.worktree ? String(request.worktree).replace(/\\/g, "/").split("/").pop() : "",
        treePath: request.worktree,
        agent: request.title || "the panel",
        description: request.description,
      });
      return;
    }
    if (type === "answered") {
      permissionsHistory.answered(request.id, { choice, by: by || "reader", via: "permission card" });
      return;
    }
    if (type === "expired") permissionsHistory.expired(request.id, { why });
  },
});

// WHAT A CUT'S OWN QUESTION READS AS, to the one reader that knows. A cut that parks on a fresh-base or turnover
// question is drawn on the approvals read (lib/jobs.js `cutAskCards`, merged in by lib/approval-feed.js under the
// same id `/api/approvals/answer` already answers for it), and this is how that read tells three states apart: the
// record is pending (a card), it was answered or closed by its window (over), or it is GONE while the row it parked
// still waits - which is a defect the read must say out loud rather than letting a parked row look merely idle
// (queue row 1750, measured 2026-12-31 05:58). Same function, same store, as the queue's `permission` hold.
jobs.permissionStatus = (id) => permissionStateOf(remoteWrites.status(id));

// The proof an AUTO-ALLOWED write really went through: the branch is on the remote. `git ls-remote` is asked a few
// times because the guard reports as it STARTS the push, not after it finishes — the first read can be a second too
// early. A push the chained version gate refused never shows up, so it never becomes a review card.
const missingRemoteVerifyLogged = new Set();
const MISSING_REMOTE_VERIFY_LOG_CAP = 200;
remoteWrites.setVerifier(async ({ worktree, remote, branch }) => {
  const name = String(branch || "").replace(/^refs\/heads\//, "");
  if (!worktree || !name) return { found: false };
  if (!existsSync(worktree)) {
    if (!missingRemoteVerifyLogged.has(worktree)) {
      if (missingRemoteVerifyLogged.size >= MISSING_REMOTE_VERIFY_LOG_CAP) {
        missingRemoteVerifyLogged.delete(missingRemoteVerifyLogged.values().next().value);
      }
      missingRemoteVerifyLogged.add(worktree);
      logger.warn(`remote write verify skipped: directory does not exist (${worktree})`);
    }
    return { found: false };
  }
  const rem = String(remote || "origin");
  const deadline = Date.now() + 30_000;
  for (;;) {
    // OFF THE LOOP, like the boot's own ls-remote (queue row 1590): this is the same ssh dial and the same
    // `CreateProcess`, paid by the handler only because a reader pressed a button - and the loop serves every other
    // reader meanwhile. The pool's `gitread` job answers `gitIn`'s own shape; no pool or a refusal reads it here.
    const out = await gitRead({ path: worktree }, ["ls-remote", "--heads", rem, `refs/heads/${name}`], { pool, timeoutMs: 12_000, kind: "heads" });
    if (out.ok && out.out) {
      const sha = out.out.split(String.fromCharCode(10))[0].split(String.fromCharCode(9))[0].trim();
      if (sha) return { found: true, sha };
    }
    if (Date.now() > deadline) return { found: false };
    await new Promise((r) => setTimeout(r, 2500));
  }
});

// ---- spawning ---------------------------------------------------------------------------
// The New-agent card, its preview and the assistant's spawner all ask the same question, so they
// ask it in one place (lib/features/spawn.js), named `spawnFeature` because node:child_process
// already owns `spawn` in this module. The two answers that go stale are passed as getters:
// /api/reload replaces `config` wholesale, and every registry refresh replaces the project array.
// The board's rows, each carrying the PROJECT it belongs to. The store keys its rows `<project>::<path>`, and one
// reader needs the name ON the row rather than beside it: the assistant's queue card draws the project first in its
// meta line, and a task with no project of its own falls back to its row's. A row that already carries one keeps it.
const rowsWithProject = () =>
  [...store.rows].map(([key, row]) => {
    const at = String(key).indexOf("::");
    return { ...row, project: row.project || (at > 0 ? String(key).slice(0, at) : null) };
  });

const spawnFeature = createSpawn({
  getConfig: () => config,
  getProjects: () => projectsOf(registry),
  jobs,
  // The rows the scanner already wrote, read at the cut: before a tree is made, the spawner asks whether the
  // project already holds an unfinished tree carrying this task (lib/spawn-reuse.js). The same rows the assistant
  // reads, so the cut and the digest cannot be told two different stories about one tree.
  getRows: rowsWithProject,
});

// ---- the reader's locks ---------------------------------------------------------------------------------------
// A worktree or a branch the reader has locked (lib/locks.js): the one record here that is the reader's and not
// git's, persisted under logs/ so it survives a restart, and consulted before ANY delete touches a tree. The row
// wears it as an emoji, so an agent reading the board sees the lock without opening anything.
const locks = new Locks({ file: config.locksFile, log });

// The big pieces of work (lib/initiatives.js): a title, a description, and which worktrees are behind each one. Like
// the lock, this is the reader's map rather than anything git knows, so it lives in a side store under logs/ and is
// overlaid onto the rows on every read - a scan that rebuilt a row cannot lose a membership it never owned.
// The registry is built first because the initiative store refuses an unknown tag id BY NAME: the door that stores a
// card's `tagIds` is the one that checks them, so no route can bypass the check.
const initiativeTags = new InitiativeTags({ file: config.initiativeTagsFile, log });
// THE BOARD-WIDE LINKS REGISTRY, built before the initiatives because the initiative store delegates its links section
// to it. One row per normalised url, each carrying the initiatives it belongs to and their own order.
const links = new Links({ file: config.linksFile, log });
// THE PER-REPO BUG LIST, one file per project in its own directory under the state store. It shares nothing with the
// queue: a bug is an observation, and only the reader promoting one files a row, through the queue's own add route.
const bugs = new Bugs({ dir: path.join(config.stateDir, "bugs"), log });
const initiatives = new Initiatives({ file: config.initiativesFile, log, tags: initiativeTags, links });
// WHAT A SETTLED RUN SAYS ABOUT ITS TREE'S INITIATIVE ATTACHMENT (queue row 1453). A worker's last act is a POST to
// this panel, so its own stream can never carry the answer: the panel reads the map and the dock at the settle and
// the completion payload reports applied / queued on <port> / not attempted. Set HERE, after all three stores exist,
// so a settle during boot cannot read one that has not been built yet; a bare Jobs (a test, a tool) leaves it unset
// and then the payload simply carries no attach fact.
jobs.initiativeFactFor = (job) =>
  runInitiativeFact({
    tree: jobTreePath(job) || job?.tree?.path || job?.worktreePath || "",
    initiatives,
    remoteWrites,
    permissionsHistory,
    port: config.port,
  });
// THE ONE-TIME FOLD, dry run first and then applied: every initiative's per-initiative links become records in the
// registry, keyed by normalised url, with the per-initiative order kept. `migratedFrom` makes a second boot a no-op;
// a links file that cannot be read is reported and left exactly as it is (the store refuses every write).
migrateLinksOnBoot({ links, initiatives, log });
// The waves of work (lib/waves.js): a sibling store keyed by initiative id, so neither document rewrites the other.
// It has no writer in this slice - the lane and GET /api/waves only read it - and it keeps the initiative store's
// refuse-not-repair rule the day a write route arrives.
const waves = new Waves({ file: config.wavesFile, log });
// Whether a wave's template id is still in the bundle, parsed once per bundle stamp (routes/waves.js). The lane reads
// a template it cannot find as unresolved, never null.
const waveTemplateExists = waveTemplateLookup(config.pipelineBundleFile);

// The sentry + the assistant's own thread. It reads the same job summaries the page does, so nothing
// here can see more than the board shows; its own clock is `settings.seconds`. `spawner` is the one act it
// can perform beyond talk: a worker, in a worktree the panel cuts, exactly the way the New-agent card does.
assistant = new Assistant({
  config,
  jobs,
  getProjects: () => projectsOf(registry),
  // The rows the scanner already produced (dirty files, commits ahead, verdict) — no second git pass — and the
  // delegated children the gateway keeps in `state.db`, which never reach a parent's run stream. Each row carries the
  // project it belongs to (see rowsWithProject), because the queue card draws that name.
  getRows: rowsWithProject,
  // The row store's write counter (lib/store.js `generation`): the queue sweep reuses its last job/row snapshot
  // while this and the job store's `revision` both stand still, instead of rebuilding the multi-megabyte replay
  // fingerprint every tick (lib/assistant/queue-ops.js `sweepSignals`).
  getRowsVersion: () => store.generation,
  getChildren: () => subagentRoster({ dbPath: path.join(hermesHome(), "state.db") }),
  spawner: spawnFeature.assistantSpawnRun,
  // The reader's per-tree owner store: WHO wakes on a tree is decided from this same record the row's owner cell
  // draws (lib/assistant.js `assistantIdForJob`), so the two cannot disagree.
  locks,
  // The initiative store, so a turn's `INITIATIVE NOTE` line lands on the piece of work it names (lib/assistant.js
  // `applyActions`). One store, the same object the initiatives tab writes, so a note logged by a turn and a note
  // typed by the reader are the same log.
  initiatives,
  // The wave store, so a cut whose row names a wave files the new tree on that wave's initiative in the same step
  // that links the row (`fileCutOnWaveInitiative`). One store, so the cut and the waves lane read one record.
  waves,
  // THE FILING'S OWN TIER AND DOCK (queue row 1198). A wave row's cut files its tree on the wave's initiative; whether
  // that filing is a fact or a question is the reader's setting, read live from the same config object the settings
  // route writes, and a question is the same card POST /api/initiatives/move raises. Without these the cut would file
  // silently at `all` - the defect this row names.
  initiativeTier: () => initiativeTierFrom(config.initiativePermissions),
  remoteWrites,
  // WHAT A ROW PARKED ON A PERMISSION RECORD IS WAITING ON. A cut's turnover ask parks its queue row on the record id
  // (lib/turnover-ask.js), and the queue's `permission` hold reads THIS answer: still pending holds the row, and a deny
  // or an expiry releases it to `queued` with the reason. The mapping lives in the module, so the hold, the server and
  // any test read the three record states the same way.
  permissionStatus: (id) => permissionStateOf(remoteWrites.status(id)),
  // THE PR RE-READ a stale MERGED verdict earns (lib/assistant/queue-read.js `staleVerdict`): the same host read the
  // wave evidence uses, so a queue row and a wave member cannot read one pull request two ways.
  readPr: readWavePrForEvidence,
  // The one act this module cannot perform itself: a RESTART line's gateway/panel restart, queued by
  // the controller and run only once the turn that asked for it has ended.
  onRestart: (spec) => restart.request(spec),
  onEvent: broadcast,
  onLog: log,
});
// THE BOARD IS BOUND TO THE SAMPLER HERE (queue row 1570). The loop-lag sampler starts near the top of the boot,
// before this assistant exists, so a pause in between is the log line it has always been; from this line on a
// system-sleep gap longer than SLEEP_GAP_WAKE_MS raises the `sleepgap` wake (lib/assistant/wakes.js).
bindSleepGapWake(assistant);
// THE MACHINE WATCHDOG IS BOUND TO THE SAME BOARD. The sentry's own pass reads the scheduled task's Last Result
// (the last check of the pass, lib/assistant.js `tick`); this is the instance a non-zero result is filed against,
// so the wake lands on #1's thread like every other rule's. Nothing here starts, stops or re-registers the task.
bindWatchdogResultWake(assistant);
// THE WAVE DRIVER (lib/waves-driver.js): one advance per settle, no clock of its own. The job store's own settle is the
// only door (`jobs.onTurnSettled`, set below), and the driver reads the queues, folds the wave, starts at most one
// member and writes its decision on the card it read - so a replayed settle, a restart or a second pass starts nothing
// twice. The row lookup is the same one the wave routes use, so a member's board row and its lane row are one read.
const waveRowFor = (project, treePath) => {
  const key = normTreePath(treePath);
  if (!key) return null;
  const rows = typeof store?.rowsFor === "function" ? store.rowsFor(project) || [] : [];
  return rows.find((r) => normTreePath(r.path) === key) || null;
};
const waveDriver = createWaveDriver({
  waves,
  assistant,
  jobs,
  rowFor: waveRowFor,
  templateExists: waveTemplateExists,
  // The one evidence reader the tab and the routes use. There is no fresh variant any more: a settle that follows a
  // merge reads a moved ref tip, and the evidence cache re-reads that member on the tip comparison alone.
  waveEvidence: (request) => readWaveEvidence(request),
  log,
});
jobs.onTurnSettled = (settle) => waveDriver.advanceSettle(settle);

// THE INITIATIVES' COUNTS, ONE COMPOSER FOR TWO SURFACES (row 975). The tree half is what the Initiatives tab's head
// draws ("N trees on this board are not filed") and it travels on GET /api/initiatives' document, folded once per
// memo rebuild; the row half costs a queue fold per assistant, so it rides GET /api/stats, the route an operator asks
// for by name. Both read `initiatives.index()`: an archived initiative is not a filing, and the tree half therefore
// counts exactly what the chart's chips draw. `rowsWithProject` is the board's own row set, so the number cannot mean
// a different board than the one on screen.
const initiativeBoardCounts = () => boardCounts({ rows: rowsWithProject(), index: initiatives.index() });
const initiativeStats = () =>
  initiativeCounts({
    rows: rowsWithProject(),
    index: initiatives.index(),
    tasks: assistant ? queueRows(assistant) : [],
  });

// WHERE A QUESTION'S NAMES COME FROM. The header's Clarify history names the assistant that asked on every row, and
// has to keep naming it after a rename: the roster is the authority, resolved at ask time for the record and again at
// read time by the route. A thread an assistant owns is that assistant's question even when the job predates the
// split and carries no `assistantId` of its own.
jobs.assistantNameFor = (id) => assistant.assistants.find((a) => String(a.id) === String(id))?.name || null;
jobs.assistantIdForThread = (thread) => assistant.assistantIdForThread(thread);
// The same records answer a PLACEMENT (lib/run-permissions.js `placeOfJob`): a permission record is scoped by the
// assistant that owns the run's thread or the tree it stands in, so a TO-started run with no stamp of its own is
// never written unscoped.
jobs.assistantIdForJob = (j) => assistant.assistantIdForJob(j);
// WHICH GATEWAY PROFILE SERVES A RUN (queue row 1027). Read at every cut, from the owning assistant's own
// settings.json - the field the reader assigns in the assistant card - so a save takes effect on the very next run
// without a restart, and a run can never be posted to a profile the settings file no longer names. A bare "" (no
// profile assigned) resolves to the default profile, which is what every run before this field used.
jobs.gatewayProfileFor = (assistantId) => String(assistant.profileOf(assistantId || undefined).gatewayProfile || "");
// WHO A CLARIFY CARD IS HANDED TO. Written onto the card at the raise, so the `Ask owner` control is on the first
// paint; the routing answer is the Assistant's (the run's assistant, or the director for an assistant's own card).
jobs.clarifyOwnerFor = (j) => assistant.clarifyOwnerFor(j);
// WHERE A CUT'S QUESTION GOES. A selection of the third base-ref kind that finds no qualifying branch refuses the cut
// and asks the reader (lib/turnover-base.js `turnoverBaseQuestion`); this is the card it is asked on - the assistant's
// own alerts list, at the `question` rule's level, carrying the reason every local branch was refused. A board with no
// assistant file yet still raises nothing here, and the refusal itself is what the caller reports.
jobs.askReader = (question) => {
  const q = question && typeof question === "object" ? question : null;
  if (!q) return null;
  return assistant.fired("question", `cut|${q.title || "turnover base"}`, {
    title: q.title || "no local turnover branch to cut from",
    detail: q.detail || "",
    severity: "warn",
  });
};
// Start priming the same index used by snapshots and row events; a slow queue file must not hold
// the listener down for the worker's entire timeout. Once ready, it broadcasts refreshed names.
const roundNamesReady = assistant.roundNameIndex.refresh().catch((err) => log(`round names: initial refresh failed: ${String(err?.message || err)}`));
// The assistant's own working directory, created before the first turn so it cannot be refused by the
// gateway: this thread does no file work, and borrowing a project checkout is what broke a live panel when
// that checkout had been deleted. Logged once, so the path is never a mystery in the boot log.
log(`assistant cwd: ${assistant.ensureCwd()}`);
assistant.start();
// A config.json that already names the pane's frame is a panel that has finished this move. Any assistant file
// still carrying the retired per-assistant key is cleaned up here, without waiting for the next save: one key, one
// owner. A config WITHOUT it is left alone on purpose — the page's migration reads those files first, and picks
// the value of the assistant it is showing.
if (config.dockMode != null) {
  const retiredDocks = assistant.retireDockField();
  if (retiredDocks.length) log(`pane frame: ${config.dockMode} — ${retiredDocks.length} per-assistant frame(s) retired from previous builds`);
}

// ---- the route prefixes cut out of this chain, mounted from one table ------------------------------------------
// Step 8 of docs/reports/module-map-2026-11-07.html moves one prefix at a time into routes/, so a prefix is a ROW here
// rather than another branch in the request chain below. A mount answers for its own paths and says `false` for
// anything else, and the loop at the top of the handler asks each row in turn. Four prefixes are rows now; a later cut
// adds its row here and changes nothing else.
//
// The state read's handler is built once, above the table: `snapshot` is a function declaration further down this file
// (hoisted, so this call is safe), and both of the state rows below are handed this one instance.
const stateRoutes = createStateRoutes({
  snapshotText,
  boardText,
  sendJsonText,
  fullReady: () => bootPassFinishedAt > 0,
  // The tick's answer (queue row 1343): a delta from the sequence the reader names, or the full frame when the
  // sequence cannot read that number exactly.
  stateFrame: stateFrameText,
});
// The collisions handler is built further down, with the book it reads (the store is created beside the review lane).
// A `const` here would be in its temporal dead zone at this point in the file, so the row resolves it per request.
let collisionsHandle = null;

// ---- the wave gate's live evidence ---------------------------------------------------------------------------------
// A wave member closes on two facts, both read on the request that asks: its pull request's state through the host's
// API (the same index the board's PR cell reads, with its 60 s TTL) and its content on the project's main branch,
// judged BY CONTENT because this repo lands by squash - a landed sha is never an ancestor, so ancestry and "ahead by
// N" are not evidence here.
//
// THE CACHE AND THE FAN-OUT LIVE IN lib/wave-evidence.js NOW. This file used to keep a 30 s memo per member and its
// own four-wide pool, which had two defects a wave could feel: a member whose main moved inside the 30 s was still
// answered from the old main (a stale landing is worse than a slow one), and the wave driver's fresh read paid the
// whole fan-out on every settle. The evidence module keys each answer on the fact that decides it (sha plus the ref's
// tip; tree plus path plus the file's stamp) and bounds the members under one budget. Nothing above it is needed:
// a warm read costs one ref-tip spawn per clone, and no member read at all.
function waveProjectNamed(name) {
  const wanted = String(name || "").trim();
  if (!wanted) return null;
  return scheduler.getProjects().find((p) => p.name === wanted) || null;
}

// The PR's state and its merged head, through the host. A number the list does not carry, an unmapped host and an
// unread list all answer `ok: false` with a sentence: prIndex turns a down host into an empty list, so "not in the
// list" is the honest answer for both, and the gate reads cannot tell either way.
async function readWavePrForEvidence({ number, project }) {
  const rec = project && typeof project === "object" ? project : waveProjectNamed(project);
  if (!rec) return { ok: false, why: `pull request #${number} cannot be read: the member names no project this panel scans` };
  const listing = prListing(docOf(hosts), rec);
  if (!listing.url) return { ok: false, why: `pull request #${number} cannot be read: ${listing.why || `host "${rec.host || "?"}" has no pull-request endpoint`}` };
  // The host that is actually asked, kept on the read's profile: a seam that reaches the network must name its host
  // and how often, never just its milliseconds.
  noteFact("pr.hosts", listing.id || rec.host || "unmapped");
  countOperation("pr.host.calls");
  let index = null;
  try {
    index = await prIndex(rec, 60, hosts);
  } catch (error) {
    return { ok: false, why: `the pull-request list for ${rec.name} could not be read (${String((error && error.message) || error)})` };
  }
  const pr = prByNumber(index, number);
  if (!pr) {
    return { ok: false, why: `pull request #${number} was not in the list ${rec.name}'s host answered - an unread list and a missing pull request read the same, so this cannot be told` };
  }
  return {
    ok: true,
    pr: {
      number: pr.number,
      state: pr.state || null,
      mergedAt: pr.mergedAt || null,
      headRefOid: pr.headRefOid || null,
      headRefName: pr.headRefName || null,
      // GitHub's own merge answer, read on the list the host already returned. A host that does not carry the two
      // fields answers null, and null is never read as "mergeable" by the READY rule.
      mergeable: pr.mergeable || null,
      mergeStateStatus: pr.mergeStateStatus || null,
      baseRefName: pr.baseRefName || null,
    },
  };
}

// Every wave member's evidence for one read, keyed by the same `waveMemberKey` the fold buckets members by. A task in
// no wave is skipped: it has no gate to feed. `paths` are the artefact paths the requesting lane's `file-exists` gates
// name (routes pass `waveFileExistsPaths`), and `checks` is the gate vocabulary the requesting answer contains, so a
// lane whose gates read only an artefact does not pay for nineteen members' pull-request and landing reads.
//
// THE CACHES ARE IN THE EVIDENCE MODULE (lib/wave-evidence.js), not here. This function only names the seams the
// composition root owns - the host read, the project registry, the clone to ask - and collectWaveEvidence bounds the
// fan-out under one budget. There is no `fresh` flag any more: a stale landing answer is prevented by comparing the
// ref's tip, not by a caller remembering to bypass a memo.
async function readWaveEvidence({ tasks = [], rowFor = () => null, paths = [], checks = null } = {}) {
  return collectWaveEvidence({
    tasks,
    rowFor,
    projectFor: (name) => waveProjectNamed(name),
    readPr: readWavePrForEvidence,
    git: gitIn,
    // The member's own tree while it exists (its object store has the PR head even after a delete, until it is
    // pruned), else the project's checkout, whose store usually still holds the landed commits.
    cwdFor: ({ task: t, project }) => {
      const tree = String(t?.worktree || "").trim();
      if (tree && existsSync(tree)) return tree;
      return project?.path || null;
    },
    // Each project compares against its own main, so a wave holding members of two projects reads both properly.
    mainRef: ({ project }) => `origin/${String(project?.mainBranch || "main")}`,
    paths: artefactPaths(paths),
    checks,
  });
}

// THE INITIATIVES READ'S MEMO, DROPPED BY A LINK WRITE. The board-wide links registry and the Initiatives tab draw the
// same records, and the tab's read is a memo (routes/initiatives.js cachedView). The handler is held here so the links
// route's onChange can drop it; it is assigned the moment the prefix table exists, before any request can arrive.
// THE PERMISSIONS POPUP'S TWO PATHS, ONE HANDLER. The read (GET /api/permissions/history) and the one write
// (POST /api/permissions/reask) share the store, the same live feeds and the same refusals, so the handler is built
// once and mounted under both prefixes - the table keys on a prefix, and /api/permissions/reask shares none with the
// read. The send is `sendPermissionsReask` below, the same two thread-send doors a clarify re-ask uses.
const permissionsHistoryRoutes = createPermissionsHistoryRoutes({
  approvals,
  // The second feed: a run's own approval is not on the transport's queue, and the popup's pending list and the
  // button's count must carry both (lib/run-permissions.js).
  runApprovals: () => runApprovals.live(),
  // The third: a card the panel's own permission box parked (a push from a local-only tree, a new turnover branch, a
  // merge, an initiative move). It was never on the CLI transport's queue either, so the popup and the button missed
  // it (lib/remote-writes.js `list`).
  cardApprovals: () => remoteWrites.list(),
  permissions: permissionsHistory,
  describe: approvalWhere,
  nameForAssistant: (id) => jobs.assistantNameFor?.(id) || null,
  jobs,
  sendReask: sendPermissionsReask,
  readBody,
  authorised,
  config,
  sendJson,
});

let dropInitiativesView = () => {};
// THE BRIEF MAY ONLY NAME A ROUTE THIS PANEL SERVES (queue row 1630). The turn handle's line tells a worker how to
// resolve `@turn <jobId>:<lid>`, and it is written into every worker's brief from lib/turn-read.js. The store is told
// the path HERE, beside the table row that mounts it, so the mount is the one fact the brief reads: a build that
// carries no turn-read row carries no line either, and the two cannot drift into disagreeing about whether the read
// exists. Assigned before the table is built, and a brief is only ever written once the panel is listening.
jobs.turnReadPath = TURN_READ_PATH;
const PREFIX_MOUNTS = [
  // Storage & cleanup (routes/maintenance.js): the one read beside the Settings tab, and the one bounded clean. Its
  // keep list is the same one the existing Clean scratch button uses — this checkout, the config's folder, the panel's
  // own state, its working folder, the scan roots and every project — asked per request because the registry moves.
  {
    prefix: MAINTENANCE_PATH,
    handles: createMaintenanceRoutes({
      getConfig: () => config,
      jobs,
      registry,
      here: HERE,
      configDir: CONFIG_DIR,
      sendJson,
      readBody,
      authorised,
      log,
    }),
  },
  // The per-assistant task queue (routes/assistant-queue.js). The factory takes the Assistant, which owns each queue's
  // file and its read-modify-write, and the transport helpers this file already imports.
  { prefix: QUEUE_PATH, handles: createQueueRoutes({ assistant, config, sendJson, readBody, authorised }) },
  // Deleting one assistant (routes/assistant-delete.js). The dry run and the real press are one handler; the
  // module refuses on live work, archives the four files and writes the roster before the directory goes.
  { prefix: DELETE_PATH, handles: createDeleteRoutes({ assistant, config, sendJson, readBody, authorised }) },
  // The digest tail's two reads (routes/assistant-digest.js): the transcript itself, and the read tool that answers
  // a row's pointer with the sending turn's final message and last few tool calls.
  { prefix: DIGEST_PATH, handles: createDigestRoutes({ assistant, config, sendJson, authorised }) },
  { prefix: READ_PATH, handles: createDigestRoutes({ assistant, config, sendJson, authorised }) },
  // The assistant card's profile picker (routes/assistant-gateway.js): the served set read at use time, and the
  // Test that asks one profile's /health and /v1/capabilities and reports what came back. The listener and the
  // panel's own key travel in through the run supervisor's `api` - the SAME door every run is posted to, so a
  // test cannot prove a profile at an address no run would use.
  { prefix: GATEWAY_PROFILES_PATH, handles: createGatewayRoutes({ assistant, config, sendJson, readBody, authorised, getApi: () => jobs.api }) },
  { prefix: GATEWAY_TEST_PATH, handles: createGatewayRoutes({ assistant, config, sendJson, readBody, authorised, getApi: () => jobs.api }) },
  // The SPAWN pre-flight (routes/assistant-spawn-check.js): what the cut would refuse, and what would fix it, asked
  // BEFORE the line is written. Read only - the same restriction the digest's reader lives under - and computed
  // from the cut's own checks (lib/spawn-check.js), so its answer cannot drift from what the cut would do.
  // The project list comes from the SAME accessor the Assistant and the Scheduler get (lib/projects.js `projectsOf`),
  // never a spelling of its own: this row once passed `() => registry.list()`, and the registry's `list` is the ARRAY
  // it cached, not a method, so every pre-flight answered "the panel could not answer that: registry.list is not a
  // function". A test (test/spawn-check-wiring.test.js) reads every accessor in this file and fails on a second shape.
  {
    prefix: SPAWN_CHECK_PATH,
    handles: createSpawnCheckRoutes({ assistant, getProjects: () => projectsOf(registry), config, sendJson, readBody, authorised }),
  },
  // The header search (routes/assistant-search.js): one read over the turns the job store kept, for one assistant
  // or all of them. The Assistant owns the store read and the thread set, the module owns the query's meaning.
  { prefix: SEARCH_PATH, handles: createSearchRoutes({ assistant, sendJson }) },
  // The Hot Agent search (routes/hot-agent-search.js): the turns the READER wrote to worker agents, newest first.
  // It reads the same job store, so the store and the transport helpers travel in beside it; the module decides
  // what a row may be and what the query means.
  { prefix: HOT_AGENT_SEARCH_PATH, handles: createHotAgentSearchRoutes({ jobs, assistant, sendJson }) },
  // The header's Clarify history (routes/clarify-history.js): one read over every question the panel has asked the
  // reader, answered or not, and the one write that re-asks a question the reader missed. The store is Jobs's own
  // (lib/clarify-history.js), the assistant roster is what names the asker, and the send is `sendClarifyReask` below -
  // the same thread-send path a reply takes - so the module owns the page shape, the refusals and the honest total.
  { prefix: CLARIFY_PATH, handles: createClarifyHistoryRoutes({ jobs, nameForAssistant: (id) => jobs.assistantNameFor?.(id) || null, sendJson, readBody, authorised, config, sendReask: sendClarifyReask }) },
  // The header's Permissions popup (routes/permissions-history.js): one read over every permission request the panel
  // has held, plus the live ones the popup may answer. The store and the live queue are both this file's, and the
  // thread-to-run lookup is the same one that records the ask, so the popup's rows and the record cannot disagree.
  // Its read and its one write are two prefixes over ONE handler (built above the table).
  { prefix: PERMISSIONS_HISTORY_PATH, handles: permissionsHistoryRoutes },
  { prefix: PERMISSIONS_REASK_PATH, handles: permissionsHistoryRoutes },
  // The state read (routes/state.js), which is the snapshot and nothing else: the store, the registry, the jobs and
  // the assistants are this file's own, so the assembled snapshot stays here and travels in as a function.
  { prefix: STATE_PATH, handles: stateRoutes },
  // The board's compact read (routes/state.js's BOARD_PATH): the same handler, the smaller projection. The stream's
  // first frame and this route answer the same bytes, so a page that fell back to polling can ask for the board
  // alone instead of the whole snapshot.
  { prefix: BOARD_PATH, handles: stateRoutes },
  // ...and the same read under its older name. A second row rather than a second branch: the table keys on a prefix,
  // and /api/audit shares none with /api/state, so the one handler above is mounted twice.
  { prefix: AUDIT_PATH, handles: stateRoutes },
  // The jobs prefix (routes/jobs.js), the second row lifted out of this file's own chain: the board's read and the
  // ten writes that settle, steer, answer and file a card. The store, the token and the assistant are this file's,
  // and the tree and PR a reattach has to name come from the board's own rows, so all of them travel in beside the
  // transport helpers.
  { prefix: JOBS_PATH, handles: createJobsRoutes({ jobs, config, assistant, broadcast, jobsChanged: broadcastJobs, gonePointers, sendJson, readBody, authorised, resolveAttach: resolveAttachTarget, treeList: treeListForJobs }) },
  // The turn handle's read (routes/turn-read.js). The store is this file's, so it travels in beside the transport
  // helpers; the module owns the handle's grammar, the projection, the caps and the 404 that names what it looked for.
  { prefix: TURN_READ_PATH, handles: createTurnReadRoutes({ jobs, config, sendJson, authorised }) },
  // The pipelines prefix (routes/pipelines.js), the third row lifted out of this file's own chain: the PDL catalogue
  // a task is put on, read through the ONE module the queue picker reads. Read-only; nothing here writes.
  { prefix: PIPELINES_PATH, handles: createPipelinesRoutes({ config, sendJson }) },
  // The rules prefix (routes/project-rules.js): a project's one-line rules, read for the header's chip and the rules
  // bar, and replaced wholesale by the one save. The writer owns config.json and the live records, so it stays here
  // and travels in; the module owns the paths, the status codes and the wire shape.
  { prefix: RULES_PATH, handles: createProjectRulesRoutes({ getConfig: () => config, registry, setProjectRules, sendJson, readBody, authorised }) },
  // The gate prefix (routes/project-gate.js): a project's fast gate, verify list and full-suite policy, read for the
  // header's chip and the gate bar, and replaced as one block by the one save. The writer owns config.json and the
  // live records, so it stays here and travels in; the module owns the path, the status codes, the wire shape and the
  // candidate detection.
  { prefix: GATE_PATH, handles: createProjectGateRoutes({ getConfig: () => config, registry, setProjectGate, sendJson, readBody, authorised, detectGate }) },
  // The landing-policy prefix (routes/project-landing.js): one project's pr-only / self-merge mode, read for the chip
  // and the bar beside the gate's, and replaced by the one save. The writer owns config.json and the live records, so
  // it stays here and travels in; the module owns the path, the status codes and the wire shape.
  { prefix: LANDING_PATH, handles: createProjectLandingRoutes({ getConfig: () => config, registry, setProjectLanding, sendJson, readBody, authorised }) },
  // The initiatives prefix (routes/initiatives.js): the tab's one read, the create and the title/description edit that
  // a reader or an assistant may make freely, and the move that parks a permission question and writes the store only
  // when the reader answers. The store, the board's rows and the queue are this file's, so they travel in beside the
  // transport helpers; the module owns the wire shape and the question's wording.
  {
    prefix: INITIATIVES_PATH,
    handles: createInitiativesRoutes({
      initiatives,
      // The board's tag registry: the read carries it (`tags`), and GET/POST/PATCH/DELETE /api/initiatives/tags answer
      // from it. A delete is composed with the initiative store beside it (carriersOfTag -> dropTag -> the registry
      // entry), which is why both stores are handed to the one module.
      tags: initiativeTags,
      // The links registry, for the other half of a tag delete: a link may carry a tag as its own with no initiative
      // anywhere, and that use refuses a delete exactly as a card's does (queue row 1580).
      links,
      remoteWrites,
      getConfig: () => config,
      registry,
      store,
      assistant,
      projectForPath: (p) => spawnFeature.projectForPath(p),
      sendJson,
      readBody,
      authorised,
      onChange: () => broadcastSnapshot(),
      // The wave lane the Initiative cards draw (lib/waves.js): the same fold GET /api/waves answers, so the tab and
      // that route cannot tell a reader two different states about one wave.
      waves,
      templateExists: waveTemplateExists,
      waveEvidence: readWaveEvidence,
      boardCounts: initiativeBoardCounts,
      log,
    }),
  },
  // The board-wide links registry (routes/links.js): the one read the Links tab draws and the writes it makes - add,
  // amend, put away (soft), restore, detach one initiative's chip, and the migration's dry run. The registry and the
  // initiative store are this file's, so both travel in beside the transport helpers; the module owns the wire shape.
  {
    prefix: LINKS_PATH,
    handles: createLinksRoutes({
      links,
      initiatives,
      // The board's ONE tag registry. The Links tab draws its chips, filters by them and mints a tag through
      // /api/links/tags, and every entry it writes is the one the Initiatives tab lists - the same store, handed to
      // both prefixes so a second vocabulary cannot exist.
      tags: initiativeTags,
      // A LINK THAT NAMES A TASK reads its owner HERE, from that assistant's queue, on every GET: the name, the role
      // label and the row's state are never stored on the link. The adapter is written against the module-level
      // `assistant` rather than capturing it, because the routes are mounted before the manager finishes booting and a
      // read that arrives during that window must answer "no owner" instead of throwing.
      owners: {
        taskHolders: (id) => (assistant && typeof assistant.taskHolders === "function" ? assistant.taskHolders(id) : []),
        taskOwnerOf: (own, id) => (assistant && typeof assistant.taskOwnerOf === "function" ? assistant.taskOwnerOf(own, id) : null),
      },
      getConfig: () => config,
      sendJson,
      readBody,
      authorised,
      // A link is a board fact: the tab takes the answer it was given, the Initiatives tab's own Links sections (which
      // read the same registry) must not answer from the memo folded before the write, and the snapshot is refreshed
      // so the chart and every other surface agree on the next paint.
      onChange: () => {
        dropInitiativesView();
        broadcastSnapshot();
      },
      log,
    }),
  },
  // The per-repo bug list (routes/bugs.js): the header's counts read, one project's entries, the create and the
  // update. ONE mount covers both paths, because /api/bugs/update starts with /api/bugs and the module's own match
  // decides which of its four answers a request gets. The store is this file's, the roster a promotion may name is
  // the assistant manager's, and the board's project names travel in so a create can say whether the project is one
  // this panel scans.
  {
    prefix: BUGS_PATH,
    handles: createBugRoutes({
      bugs,
      assistants: () => (assistant && Array.isArray(assistant.assistants) ? assistant.assistants : []),
      projectKnown: (name) => projectsOf(registry).some((project) => String(project?.name || "") === String(name || "")),
      // The checkout a bug's re-check reads. The registry is the one place the board's project NAMES and paths agree, so
      // the route never guesses a folder from a name; a name this panel does not scan answers null and the route says so.
      projectPath: (name) => {
        const hit = projectsOf(registry).find((project) => String(project?.name || "") === String(name || ""));
        return hit && hit.path ? String(hit.path) : null;
      },
      getConfig: () => config,
      sendJson,
      readBody,
      authorised,
      log,
    }),
  },
  // The waves of work: the lane's own read and the four writes that author one (routes/waves.js). The store, the
  // initiative store (the 404 on an unknown initiative), the tier's config and the permission box are this file's, so
  // they travel in beside the transport helpers; the module owns the paths, the wire shape and the question's wording.
  {
    prefix: WAVES_PATH,
    handles: createWavesRoutes({
      waves,
      assistant,
      store,
      sendJson,
      templateExists: waveTemplateExists,
      waveEvidence: readWaveEvidence,
      initiatives,
      getConfig: () => config,
      readBody,
      authorised,
      remoteWrites,
      log,
    }),
  },
  // The reports a task left behind (routes/reports.js): GET /api/reports lists the .html reports its thread declared or
  // its tree carries, and /api/reports/view serves one sandboxed. The queue is read through the waves module's own
  // flattening because a task id is per-assistant and the THREAD is the key the chip's row can name. The deliverables
  // store is a getter: this table is built before the store exists in this file, and the read is per request anyway.
  {
    prefix: REPORTS_PATH,
    handles: createReportsRoutes({
      taskRows: () => queueRows(assistant, typeof assistant?.queueContext === "function" ? assistant.queueContext() : null),
      deliverables: { list: () => deliverables.list() },
      projectRoot: (name) => {
        const project = (registry.projects || []).find((p) => p && p.name === name);
        return project && project.path ? project.path : null;
      },
      sendJson,
      log,
    }),
  },
  // The pre-written prompts an initiative's assistant rows offer (routes/initiative-prompts.js): one read of
  // docs/initiative-prompts.json per request, so a prompt is edited on disk without a rebuild, and the shape check
  // that names a malformed template in the popup instead of letting it reach a composer half-filled.
  { prefix: PROMPTS_PATH, handles: createInitiativePromptsRoutes({ sendJson }) },
  // The turnover prefix (routes/project-turnover.js): the branch a project's work rolls up into, drawn in the project
  // settings and read by every cut. Same writer, same transport, its own path.
  { prefix: TURNOVER_PATH, handles: createProjectTurnoverRoutes({ getConfig: () => config, registry, setProjectTurnover, sendJson, readBody, authorised, remoteWrites, deleteBranch: deleteTurnoverBranchFor, log }) },
  // The sweep prefix (routes/sweep-branches.js): GET is the dry run the project header's press draws, POST is that
  // plan's press. The live-run evidence is this panel's own run cards - the same read the container facts use - so a
  // branch a live run holds is kept here exactly as it is kept when the tool is pointed at the panel's /api/jobs.
  {
    prefix: SWEEP_PATH,
    handles: createSweepBranchRoutes({
      getConfig: () => config,
      registry,
      sendJson,
      readBody,
      authorised,
      log,
      git: gitIn,
      liveTrees: () =>
        (jobs.list() || [])
          .filter((j) => j && isLiveJobStatus(j.status))
          .map((j) => jobTreePath(j))
          .filter(Boolean),
    }),
  },
  // The sweep's grant prefix (routes/prune-allow.js, queue row 1729): GET is the grant on disk, POST mints the reader's
  // grant for the paths a dry run printed. The tool is the only actor; this route cannot sweep anything itself.
  {
    prefix: PRUNE_ALLOW_PATH,
    handles: createPruneAllowRoutes({
      getConfig: () => config,
      sendJson,
      readBody,
      authorised,
      log,
      stateDir: () => config.stateDir,
    }),
  },
  // The collision prefix (routes/collisions.js): every pair the panel knows about with its evidence, the reader's
  // "bring this to me", and the ruling that both assistants are told about. The book, the sweep and the queue write
  // are this file's, so the handler is resolved per request (see `collisionsHandle` above).
  { prefix: COLLISIONS_PATH, handles: (req, res, ctx) => (collisionsHandle ? collisionsHandle(req, res, ctx) : false) },
  // The cleanup prefix (routes/project-cleanup.js): POST /api/projects/<name>/cleanup. The route owns the path match
  // and the wire shape; the remover is the board's OWN delete path, so a cleanup cannot arrive one guard short of
  // the row's x. `onApplied` is what the board needs after an act: a removed tree's row is dropped and its event
  // broadcast, exactly as POST /api/worktree/delete does for one tree.
  {
    prefix: CLEANUP_PREFIX,
    handles: createProjectCleanupRoutes({
      getConfig: () => config,
      registry,
      jobs,
      locks,
      removeTree: removeTreeWithLedger,
      sendJson,
      readBody,
      authorised,
      log,
      ownPath: () => process.cwd(),
      // The remover's platform seam, for the reason lib/worktree-remove.js has one: on Windows removing a tree also
      // recycles it, and a test that drove a real apply would fill the reader's Recycle Bin with scratch repos. The
      // env var is the only way a test reaches it through the HTTP route; nothing in a normal run sets it.
      platform: process.env.WTGUI_TEST_PLATFORM || process.platform,
      onApplied: cleanupAppliedToBoard,
      queueTasks: cleanupQueueTasks,
    }),
  },
  // The containers prefix (routes/containers.js): the labelled containers a tree left behind, and the on-demand
  // teardown of them - the same function the settle calls (lib/container-teardown.js), for a tree whose run is long
  // gone. The route owns the wire shape and the status codes; the daemon work is the module's.
  { prefix: CONTAINERS_PATH, handles: createContainerRoutes({ getConfig: () => config, sendJson, readBody, authorised, log }) },
];
// The initiatives handler is the one place the links route's onChange reaches: its memo is dropped whenever a link is
// written, so the Initiatives tab's own Links sections answer from the registry as it is now, not as it was folded.
    dropInitiativesView = PREFIX_MOUNTS.find((mount) => mount.prefix === INITIATIVES_PATH)?.handles?.dropView || (() => {});
// The reset's route: the gateway client, the store path and the single-flight map live in that module; this file only
// hands the same transport helpers to it and mounts it below.
const resetRoutes = createResetRoutes({ assistant, config, sendJson, readBody, authorised });
// The ticket watch's raise path: `POST /api/ticket-watch/wake` is a DOOR onto `assistant.wake` — the ladder the
// sentry, the COMPLETE chip and an alert hand-over all use — because a cron process cannot call an object inside
// this one. The module owns the path match, the refusals and the answer; nothing else here knows it exists.
const ticketWatchRoutes = createTicketWatchRoutes({ assistant, config, sendJson, readBody, authorised });

// The window one queue row opens: the task's pipeline, stage by stage. Same Assistant, same transport; a GET that
// writes nothing, and a refusal carried as a value so the dialog can draw the reason.
const pipelineWindowRoutes = createPipelineWindowRoutes({ assistant, config, sendJson });
// What the window's assignment control offers: the bundle's pipelines and their stages, in order. A read of the same
// file the window resolves against, so the control cannot offer a stage the window would then call unresolved.
const pipelineCatalogueRoutes = createPipelineCatalogueRoutes({ config, sendJson });
// …and the import that appends to that same file: a studio export goes in beside what is already there, a duplicate
// pipeline id is refused by name, and the merged document is re-read by the loader before it is written. `seedFile` is
// the bundle this checkout ships, so `{seed: true}` can repair a live file the loader refuses without the page ever
// carrying the document or naming a path.
const pipelineBundleImportRoutes = createPipelineBundleImportRoutes({
  config,
  sendJson,
  readBody,
  seedFile: config.pipelineBundleSeedFile || "pipeline-bundle.seed.json",
});

// ---- restarting the gateway, or this panel ---------------------------------------------
// Everything that touches the outside world is injectable (lib/restart.js), which is what lets
// tools/verify-restart.mjs prove the queueing, the health wait and the resume without bouncing the
// live gateway or the live panel.
restart = new RestartController({
  config,
  jobs,
  assistant,
  home: hermesHome(),
  // The version THIS boot serves. It is read once above, before the file could be bumped on disk: `packageVersion`
  // hands in the file as it stands at request time, and a restart is refused only when the two are the same version.
  version: VERSION,
  packageVersion,
  hermesBin: config.hermesBin || null,
  credentials: () => jobs.panelDoor(),
  log,
  onState: (state) => broadcast({ type: "restart", restart: state }),
  // A panel restart exits through the same path a signal uses, so the replacement can bind the port.
  shutdown: (code) => shutdown(code),
});
// The sentry cannot report its own clock stopping, and a restart leaves its last turn `interrupted` with
// nobody to notice: both are the server's business. The watchdog repairs the timer from outside (its own
// tick() only catches throws), and the resume wakes the assistant once if the restart cut a turn in half.
assistant.resumeAfterRestart();
const assistantWatchdogTimer = setInterval(() => {
  try {
    const h = assistant.supervise();
    if (h.restarted || h.stale) log(`assistant watchdog: ${h.restarted ? "timer restarted" : ""}${h.restarted && h.stale ? " · " : ""}${h.stale ? "stale pass ran" : ""}`);
  } catch (err) {
    log(`assistant watchdog: ${String((err && err.message) || err)}`);
  }
}, 10_000);
assistantWatchdogTimer.unref?.();

// A panel restarted by its own restart action left a record: the replacement waits for the gateway,
// proves it with ONE REAL TURN (never with the port), and only then wakes the assistant once with
// the completion payload of everything the restart interrupted. A clean boot has no record and costs
// nothing.
setTimeout(() => {
  void restart.resumePending().catch((e) => log(`restart resume failed: ${String((e && e.message) || e)}`));
}, 3_000).unref?.();

// A gateway restart nobody asked for. Runs stop reporting while the panel is still up: their streams
// dropped and the gateway no longer knows the run ids. Every run it lost is given ONE terminal status
// (interrupted, with the restart recorded as what ended it) and the same single resume wake the panel
// fires for a restart it did ask for. Swept here rather than in the sentry: the sentry owns no network
// call, and this is the only place that can see a run stop reporting.
let sweepingOrphans = false;
const orphanSweepTimer = setInterval(() => {
  if (sweepingOrphans || !assistant) return;
  sweepingOrphans = true;
  void jobs
    .sweepOrphanedRuns()
    .then((lost) => {
      if (!lost.length) return;
      log(`gateway restart detected: ${lost.length} run(s) stopped reporting (${lost.map((j) => j.id).join(", ")})`);
      assistant.wakeAfterRestart(lost, {
        target: "gateway",
        detected: true,
        reason: "the gateway was restarted and the panel did not ask for it",
      });
    })
    // THE TREE READ BEFORE A LOOP NOTICE (queue row 1184): a live run whose console already shows a repeat has the
    // newest write under its tree read here, at most once per 15s, so the wake and the loop steer can tell the
    // red-green rhythm from a real loop. First in the chain, because every rule after it reads the stamp.
    .then(() => jobs.sweepLoopTrees())
    // The SAME clock reaps a worker run that has gone quiet past its own budget, and asks a thread that has
    // passed its compaction threshold to compact. No second scheduler: one clock, one board read, and each rule
    // carries its own per-card guards (lib/jobs.js sweepStalledRuns / sweepCompaction).
    .then(() => jobs.sweepStalledRuns())
    .then((reaped) => {
      if (!reaped.length) return;
      log(
        `stall reaper: ${reaped.length} run(s) went quiet past their budget and were stopped (${reaped
          .map((j) => `${j.id}: ${j.reaped?.quietSeconds || "?"}s quiet`)
          .join(", ")})`,
      );
    })
    .then(() => jobs.sweepStrandedRuns())
    .then((stranded) => {
      if (!stranded.length) return;
      log(
        `stranded: ${stranded.length} run(s) waiting on something the gateway no longer holds (${stranded
          .map((j) => `${j.id}${j.stranded?.treeName ? ` in ${j.stranded.treeName}` : ""}`)
          .join(", ")})`,
      );
    })
    // The landing time box (lib/watchdog.js): flag, on the card, a live landing that has not pushed by minute 15,
    // and name the mechanical repair. It emits only when a flag appears or clears, so a quiet landing is not
    // repainted every 15 seconds. Nothing is stopped here: the kill stays the manager's.
    .then(() => {
      const flagged = jobs.sweepLandingBoxes();
      if (!flagged.length) return;
      log(
        `landing box: ${flagged.length} landing(s) past the box without a push (${flagged
          .map((j) => `${j.id}: ${j.label || j.thread}`)
          .join(", ")})`,
      );
    })
    // THE THREE STEERS a live run is owed (lib/run-budget-steer.js): a row whose PR reads MERGED is steered to stop
    // and report, a run past its budget with no commit in the window is told once what is owed, and one tool call
    // repeated three times with the same input is steered once per run and input to read it once, kill it, or run
    // it in the foreground, then finish. All three go through the same steer path a person's reply uses, so the
    // worker sees one message on its own turn and the panel never starts a second run on the same files. Its own
    // catch, so a refused steer cannot take the compaction pass down with it.
    .then(() => assistant.steerLiveRuns())
    .then((steered) => {
      const landed = (Array.isArray(steered) ? steered : []).filter((s) => s && s.ok);
      if (!landed.length) return;
      log(`run steers: ${landed.length} run(s) told what is owed (${landed.map((s) => `#${s.taskId} ${s.kind}`).join(", ")})`);
    })
    .catch((e) => log(`run steers failed: ${String((e && e.message) || e)}`))
    .then(() => jobs.sweepCompaction())
    .then((asked) => {
      if (!asked.length) return;
      log(
        `compaction: ${asked.length} thread(s) past the ${jobs.compactPercent}% threshold (${asked
          .map((a) => `${a.id}: ${a.state || (a.ok ? "asked" : "skipped")}`)
          .join(", ")})`,
      );
    })
    .catch((e) => log(`orphan sweep failed: ${String((e && e.message) || e)}`))
    .finally(() => {
      sweepingOrphans = false;
    });
}, 15_000);
orphanSweepTimer.unref?.();

// The installed guards read their policy from files of their own, so a config.json edited by hand while the panel
// was down is mirrored into them once at boot. Silent when nothing is installed, which is the case on a fresh clone.
setTimeout(() => {
  void refreshGuards()
    .then((out) => {
      const refreshed = out.filter((o) => o && o.ok);
      if (refreshed.length) log(`push guard: ${refreshed.length} project(s) refreshed at boot (policy ${config.remoteBranchPolicy})`);
    })
    .catch((e) => log(`push guard refresh failed at boot: ${String((e && e.message) || e)}`));
}, 4_000).unref?.();
// The panel's four LOOKS as every snapshot carries them. null is a FACT, not an omission: config.json has no `looks`
// record at all, which is what the page's one-time adoption reads as "the server has none - take this browser's
// values once" (public/core/looks.js). A record with no project colours is `{projectHues:{}, ...}`, because the reader
// has been here and cleared them; the two must not look alike or a reset would be re-adopted on the next load.
const looksOut = () => (config.looks ? looksCopy(config.looks) : null);
// WHICH of the record's fields the FILE holds. `looksOut` always answers a complete record (the page paints one),
// so without this a panel whose config.json was written before the add-agent bar's green and the command card's
// numbers existed would answer the DEFAULT for them - and the reader's saved value would be painted over on the
// first frame. The page adopts a name this list omits, once, through the route's per-name compare-and-set.
const heldOut = () => (Array.isArray(config.looksHeld) ? config.looksHeld.slice() : looksHeld(config.looks));

const settingsOut = () => ({
  version: VERSION,
  refreshSeconds: config.refreshSeconds,
  worktreeSeconds: config.worktreeSeconds,
  midSeconds: config.midSeconds,
  dormantSeconds: config.dormantSeconds,
  liveSeconds: config.liveSeconds,
  slowSeconds: config.slowSeconds,
  // How long a parent collapsed by the reader keeps its cards as they were before every one of them is written into
  // the page's remembered fold set. 0 disables the cascade. It travels with every snapshot for the same reason the
  // age threshold does: the timer that reads it is the page's own, and a tab opened before the number moved has to
  // agree with the file.
  collapseAfterSeconds: config.collapseAfterSeconds,
  // The assistant pane's frame: the panel's ONE choice (`docked` or `floating`), or null on a panel that has never
  // made one — which the page reads as "docked" and, when an assistant's file still carries the retired key,
  // migrates. It travels with every snapshot because the frame is drawn from it on every render.
  dockMode: config.dockMode,
  fetchSeconds: config.fetchSeconds,
  liveMinutes: config.liveMinutes ?? 5,
  // How many of a project's worktrees its chart draws before the reader opens the rest. It travels with every
  // snapshot for the same reason the collapse cascade does: the count decides which rows are in the DOM, and a tab
  // opened before the number moved has to agree with the file. `hideOlderDaysIgnored` is the retired age key's
  // presence, so the settings sentence can name it instead of ignoring the reader's file in silence.
  chartTopCount: config.chartTopCount,
  // THE TASK CARD'S PRICE LIMIT (queue row 1322), in dollars: the figure the card's total is coloured against, READ by
  // the renderer where the chip's band is decided (public/board/queue-row.js) rather than copied into it. It travels
  // with every snapshot because a tab opened before the reader moved it has to colour the same total the file does.
  // 0 means NO limit: the chip then draws NEUTRAL and its hover says nothing is limited. The default is 10
  // (TASK_PRICE_LIMIT_USD_DEFAULT), which is what every card coloured against before this setting existed.
  taskPriceLimitUsd: config.taskPriceLimitUsd,
  // THE REASONING ROWS' OWN SIDE MARGIN (queue row 1308), in px: the inset a thinking row keeps inside the console's
  // box. It travels with every snapshot for the same reason the price limit does: a tab opened before the reader moved
  // it has to draw the same row, and the applier that writes the CSS variable runs on this payload
  // (public/settings.js applySnapshotPanes). 10 is the default and is the console text side margin the reasoning rows
  // have always taken, so a panel that never saves this key draws exactly what it drew before the row existed.
  conThoughtSide: config.conThoughtSide,
  // THE REASONING BLOCK'S OWN WIDTH (queue row 1475), in ch: the measure of a thinking block's reading column. It
  // rides the same payload and the same applier hook as the side margin above, so a tab opened before the reader moved
  // it draws the same column. 68 is the default and the stylesheet's own fallback, so a panel that never saves this
  // key draws exactly the 68 characters row 1389 built.
  conThoughtMeasure: config.conThoughtMeasure,
  hideOlderDaysIgnored: config.hideOlderDaysIgnored === true,
  // The two live-tree caps a SPAWN is refused on (Settings > Board). They travel with every snapshot for the same
  // reason the collapse cascade does: the page paints the numbers and says which cap would refuse a cut, and a tab
  // opened before the reader moved one has to agree with the file. The cut reads the same two keys from config on
  // every check, so a save is in force for the very next SPAWN.
  treeCapPerAssistant: config.treeCapPerAssistant,
  treeCapPerBranch: config.treeCapPerBranch,
  // WHICH FILE SUPPLIED EACH CAP, WHAT IT SAID AND WHAT IS IN FORCE (queue row 1230). The record is per key so the
  // Settings row can name the file instead of saying "config.json" about a file the reader never opened: a panel
  // whose cap comes from a config.json moved into the data directory, or one whose stored 6 was rejected for a typo,
  // would otherwise be indistinguishable from a panel that simply has the default. `settingsWarnings` carries the
  // sentences for whatever was rejected (empty when both keys are accepted), so a tab opened any time after the boot
  // reads the same fact the boot logged.
  treeCapSources: config.treeCapSources || null,
  settingsWarnings: Array.isArray(config.settingsWarnings) ? config.settingsWarnings.slice() : [],
  // The chart's hidden columns travel with every snapshot for the same reason the age threshold does: the table's
  // header and rows are built from this list, and a page that opened before the setting moved has to agree with it.
  hiddenColumns: config.hiddenColumns,
  // The panel's four LOOKS: the project theme colours, the console's size and weight, and the console's row spacing.
  // They travel with every snapshot because the paint path is on the page and a tab opened on another origin (or in a
  // browser with no site data) has no cache to paint from. null means this panel has no record yet, which is the one
  // thing the page's adoption keys on - see lib/looks.js.
  looks: looksOut(),
  // The names the record's file is actually speaking about (lib/looks.js `looksHeld`): the four this panel has
  // carried since the record existed, plus the add-agent bar's green and place and the command card's numbers for a
  // file written after this row. A name NOT in this list is one the page may adopt from its own cache, once.
  looksHeld: heldOut(),
  // The turn budget is the assistant's own knob, but the General tab paints it beside the scan numbers, so one
  // answer carries all three: the live value when the assistant exists, zero (off) before it is built.
  briefingBudgetChars: Number((assistant && assistant.settings && assistant.settings.briefingBudgetChars) || 0),
  threads: config.threads,
  host: config.host,
  defaultCwd: config.defaultCwd,
  worktreeSource: String(config.discovery?.worktreeSource || "git").toLowerCase(),
  scanMode: config.scanMode === "visible" ? "visible" : "all",
  // The tier gate's own numbers travel with every snapshot: the page's All/7d button is a VIEW of the server's
  // tier, so its label and its sentence have to read the window the server actually applies, not a second 7
  // written into the client.
  tierDays: config.tierDays,
  tierBuckets: config.tierBuckets,
  tierCheckSeconds: config.tierCheckSeconds,
  // Which folders the board scans, as config.json states them, plus whether the fallback is the one in force. It
  // travels with every snapshot for the same reason the column list does: the Settings list is drawn from this fact,
  // and a tab opened before another browser (or a hand edit) moved it has to agree with the file.
  scanRootsConfigured: config.scanRootsConfigured || [],
  scanRootsFallback: config.scanRootsFallback === true,
  // The folder an empty list means, named rather than derived on the page: the Settings tab says which folder is
  // scanned instead, and a page that worked it out for itself could name a different one after a move.
  scanRootsFallbackPath: DEFAULT_SCAN_ROOT,
  scanVisible: scheduler ? scheduler.visibilityReport() : null,
  // Whether a branch may exist on a remote at all. It travels with every snapshot because the Settings row, the
  // spawn card's default and the permission box all read the same fact — and the guard's own copy of it is written
  // from here too, so a hook cannot be reading a different policy than the page shows.
  remoteBranchPolicy: config.remoteBranchPolicy,
  remoteBranchPolicyLabel: policyLabel(config.remoteBranchPolicy),
  // The policy actually in force per project, because the global is only the default: a project's own entry in
  // config.json (this panel, heroes-js) overrides it, and the page must be able to say which repo is which.
  remoteBranchPolicies: Object.fromEntries(
    (registry?.projects || []).map((p) => [p.name, policyForProject(p, config.remoteBranchPolicy)]),
  ),
  // The TWO push controls: one for a new branch, one for an existing one, each one of
  // allow-all / allow-name-gate / always-ask / never. `pushPermissions` carries the four values, every repository
  // section, and every project's resolved pair; the page draws the card's selects and the Settings → Repo tab from
  // it and never re-derives precedence. The legacy `remoteBranchPolicy` below is still READ for the brief paragraph
  // (lib/jobs.js) and reported by the Permissions tab, but it no longer decides a push.
  pushPermissions: pushPermissionsOut(),
  remoteWriteSeconds: config.remoteWriteSeconds,
  // Whether an agent may take a worktree off the disk by itself once its work has landed, and which projects that
  // would actually apply to. The switch is the board's veto; the list is the projects that carry their own
  // `releaseWorktrees` grant. Both travel with the snapshot so the Settings row can say what is really in force
  // instead of implying that "on" means every repository is open.
  agentCleanup: agentCleanupFrom(config.agentCleanup),
  releaseProjects: (registry?.projects || []).filter((p) => releasesEnabled(p)).map((p) => p.name),
  // The initiative permission tier travels with every snapshot because the Settings select, the Initiatives tab's
  // own line and the card all read the same fact - and a tab opened before another browser moved it has to agree with
  // the file. `initiativeTiers` is the four rows, so no surface invents a fifth label.
  initiativeTier: initiativeTierFrom(config.initiativePermissions),
  initiativeTiers: INITIATIVE_TIER_INFO.map((row) => ({ id: row.id, label: row.label, hint: row.hint })),
  // The order the Initiatives tab draws in, and the two labels. It travels with every snapshot for the tier's reason:
  // a tab opened before another browser moved the switch has to agree with the file.
  initiativeOrder: initiativeOrderModeFrom(config.initiativeOrder),
  initiativeOrders: INITIATIVE_ORDER_INFO.map((row) => ({ id: row.id, label: row.label, hint: row.hint })),
  // THE LINKS TAB'S ORDER, AND THE TWO ROWS THE CONTROL DRAWS. It travels with every snapshot for the same reason:
  // the pane sorts the rows it already holds from this value, so a reload (or a tab opened after the save) reads the
  // order the file carries instead of a URL or a page-local guess. lib/link-view-order.js owns the ids and the words.
  linksSort: linkSortModeFrom(config.linksSort),
  linksSorts: LINK_SORT_INFO.map((row) => ({ id: row.id, label: row.label, hint: row.hint })),
  spawnEnabled: true,
});

// ---- which folders the board scans ------------------------------------------------------------------------------
// `scanRoots` is the one setting the board is literally made of: every git repo under these folders is a project, and
// the page draws one card per folder. Until this route existed it could only be changed by editing config.json and
// restarting, which is why the board could only ever draw the one card the file happened to name.
//
// The answer carries BOTH lists on purpose. `scanRoots` is what discovery walks (the fallback included), while
// `scanRootsConfigured` is what the file says and `scanRootsFallback` says the file names none — an empty board with
// no explanation reads as a bug, and the Settings tab needs the second pair to say which folder is being scanned
// instead. `scanRootsDetail` is per-row existence, so a folder that has been moved or deleted since it was added says
// so in the list rather than vanishing into a silent empty card.
async function scanRootsOut() {
  const detail = [];
  for (const p of config.scanRootsConfigured || []) {
    let exists = false;
    try {
      exists = (await stat(p)).isDirectory();
    } catch {
      exists = false;
    }
    detail.push({ path: p, exists });
  }
  return {
    scanRoots: config.scanRoots || [],
    scanRootsConfigured: config.scanRootsConfigured || [],
    scanRootsFallback: config.scanRootsFallback === true,
    scanRootsFallbackPath: DEFAULT_SCAN_ROOT,
    scanRootsDetail: detail,
  };
}

// Every entry is checked, not just the new one: the route REPLACES the list, so a body is the whole truth about what
// the board will scan. Each refusal names the entry it is about — "invalid scan root" over a list of five folders
// leaves the reader guessing which one, and the reader here is a person typing paths.
async function readScanRootsBody(body) {
  const raw = body?.roots;
  if (!Array.isArray(raw)) return { error: "roots must be an array of folder paths (send [] to scan the panel's own parent folder)" };
  const out = [];
  const seen = new Map();
  for (const entry of raw) {
    const given = String(entry ?? "").trim();
    if (!given) continue; // a blank row in the list is not an error, it is a row nobody filled in
    const p = normRoot(given);
    if (!path.isAbsolute(p)) {
      return { error: `${given} is not an absolute path — name the whole folder, starting at the drive or the root` };
    }
    let st;
    try {
      st = await stat(p);
    } catch {
      return { error: `no such folder: ${given}` };
    }
    if (!st.isDirectory()) return { error: `${given} is not a folder — it is a file, and only folders can be scanned` };
    // Windows paths are case-insensitive and both slash forms are in use on this box, so "the same folder" is the
    // normalised, lowercased path. A duplicate is refused rather than silently collapsed: the list is short enough to
    // read, and a row that quietly disappears when the reader adds it again is worse than a sentence.
    const key = p.toLowerCase();
    if (seen.has(key)) return { error: `${given} is already in the list (as ${seen.get(key)})` };
    seen.set(key, p);
    out.push(p);
  }
  return { roots: out };
}

// The Matrix bridge the Gateway tab owns. One instance, constructed once: the pid file, the log and the last
// `--self-test` are facts about THIS process's child, so a second object would be a second truth. Its boot spawn
// is fired from the listen callback below, once the port is bound — the panel comes up first, and a bridge that
// cannot start surfaces as `state().boot` on the Gateway tab rather than in a log line nobody reads.
const matrixBridge = new MatrixBridge({ config, onLog: log });

// The settings row joins the table rather than sitting in its literal above: two of the facts it carries
// (matrixBridge and settingsOut) are consts declared below that table, so the factory can only be built once they
// exist. PREFIX_MOUNTS is still the one place the route is mounted from, and the settings prefix shares nothing
// with any row above it, so the order the loop walks is unchanged in effect.
PREFIX_MOUNTS.push({
  prefix: SETTINGS_PATH,
  handles: createSettingsRoutes({
    getConfig: () => config,
    jobs, registry, assistant, scheduler, matrixBridge, broadcast, snapshot, settingsOut, log, patchPanelConfig,
    dropBoardText,
    pushKindOf, setProjectPushSetting, setRepoPushSetting,
    readScanRootsBody, scanRootsOut, applyScanRoots,
    chartTopCountFrom, collapseAfterSecondsFrom, taskPriceLimitUsdFrom, conThoughtSideFrom, conThoughtMeasureFrom, rebuildPool,
    CONFIG_PATH, HERE, DEFAULT_SCAN_ROOT,
    sendJson, readBody, authorised,
  }),
});

// The policy the Bridge tab edits and the bridge turn carries. One store, one file, one precedence rule
// (panel text > WTGUI_MATRIX_POLICY > the template); `statePaths` derives the file so a sandbox and a real
// install cannot disagree about where it lives. It never touches bridge.env.
const matrixPolicy = new MatrixPolicyStore({
  file: statePaths(config).matrixPolicyFile,
  env: process.env,
  template: matrixPolicyTemplate(),
});

// The bridge's reminders, beside that policy and distinct from it: the policy is how it speaks, this is what it
// was asked to remember. `watches` is a GETTER over the Assistant's own list, so the read-only view is current on
// every request; nothing in this store can write it, and the route refuses a body that asks it to.
const matrixReminders = new MatrixRemindersStore({
  file: statePaths(config).matrixRemindersFile,
  watches: () => assistant?.watches || [],
});

// ---- the Element room: every wait on a person, over the bridge above -----------------------------------------
// The panel's third surface for a human decision, and the only one that is not this page. A clarify card, a run's
// approval and the permission box above all go out through the bridge that is ALREADY running — its `outbox.txt`
// for what leaves, its own stdout log for what arrives — and the letter that comes back is applied through the
// same control call the card's button posts. One message per wait, edited in place as it resolves; a send that
// fails is a record on the Gateway tab's Element block instead of a log line nobody reads.
//
// The channel is handed the SAME `matrixBridge.state()` the Gateway tab draws, so "the bridge is running" means
// one thing on this panel: the OS's verdict on the pid the panel recorded, never the existence of a file.
const element = new ElementChannel({
  config,
  jobs,
  approvals,
  assistant,
  getProjects: () => projectsOf(registry),
  getRows: rowsWithProject,
  bridge: createBridgeChannel({ config, status: () => matrixBridge.state() }),
  onLog: log,
  onEvent: broadcast,
});
// One pass every few seconds: the waits that appeared go out, the ones that resolved close in place, and the
// room's replies are read. The module serialises its own passes, so a slow send delays the next pass rather
// than producing a second message; a failure is logged and the block still shows the record.
const elementSweepTimer = setInterval(() => {
  void element.sweep().catch((e) => log(`element: sweep failed: ${String((e && e.message) || e)}`));
}, 3_000);
elementSweepTimer.unref?.();

const normPathKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// ---- renaming a worktree ---------------------------------------------------------------------
// A tree is cut from the prompt, so its name is the prompt: cut at 24 characters, usually mid-word, and about what the
// reader typed rather than what the agent worked out it was doing. Renaming it is the directory and the branch plus
// the panel's own bookkeeping - the jobs that ran there (a run's body carries its cwd), the store's row, and the row
// the board draws.
//
// A tree is named ONCE, and the record of that (who, when — lib/tree-names.js, constructed above) is what stops a
// name churning. There are exactly two ways a name is written: the automatic half (`once: true`, from the run that
// CUT the tree, the moment its session title first exists) and the deliberate half (the ✎ in the row, i.e.
// a reader asking), which may replace a name because replacing a name is the point of it. A tree the panel found
// rather than cut is seeded under the name it was found with and is never the automatic half's to move. Either way
// the six-hex tag is kept and the 409 stands while an agent is running in the tree.
//
// Seeding is what makes the first of those safe. Every tree the panel enumerates and has never recorded is written
// down under its CURRENT name, attributed to the panel, before a run can be offered the chance to rename it: the
// fleet that existed when the ledger shipped has no entry, and "no entry" used to read exactly like "a tree waiting
// for its one name" — so nothing but the job's own `existing` flag stood between those trees and a rename, and a flag
// set wrong moved a tree the reader considers fixed.
function seedTreeName(project, tree) {
  try {
    const dir = String(tree?.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!dir) return false;
    // The project's own checkout is not a tree the panel names, and `renameWorktree` refuses it by this same
    // comparison. A record for it would also put "named by the panel" on the one row whose name is the folder's.
    if (normPathKey(project?.path) && normPathKey(project.path) === normPathKey(dir)) return false;
    const name = path.basename(dir);
    const branch = String(tree?.branch || "").replace(/^refs\/heads\//, "") || null;
    const key = treeKey({ project: project?.name, path: dir, branch });
    const rec = treeNames.seed(key, {
      name,
      dir,
      branch,
      tag: tagOf(dir) || tagOf(branch) || null,
      by: "the panel",
      how: "seeded — this tree was already here the first time the panel listed it, so its name is the one it had",
      at: new Date().toISOString(),
    });
    if (rec) log(`tree-names: seeded ${project?.name || "?"}::${name} as it was found — this name is fixed`);
    return Boolean(rec);
  } catch (e) {
    log(`tree-names: could not seed ${tree?.path || "a tree"}: ${String((e && e.message) || e)}`);
    return false;
  }
}

// One `git worktree list` per project at boot, so the fleet that predates the ledger is written down before the
// first job event is considered for naming. Bounded in time and width, and it never rejects: a project whose git
// cannot answer is seeded by its own discovery pass instead, which calls the same hook on every listing.
//
// THE SPAWN LEAVES THE LOOP, NOT JUST THE TURN (queue row 1588). This sweep used to call `worktreeList(project.path)`
// itself, four lanes wide, while the boot pass was running - and on this host one `CreateProcess` IS the block: `git
// worktree list` measured 250-1894 ms of held loop per project, 46 slow main-thread spawns in the boot window, 21.8 s
// of them in total, most of it here. Every stall the panel's own sampler wrote carried `activity: full pass (boot)`
// because the pass was the thing running, which is what sent the row looking for a chunk inside a pass that already
// yields every 100 ms. A yield between projects cannot split a CreateProcess; the spawn has to leave the loop.
//
// The listing is the same call in a worker (the pool's `worktrees` job is `worktreeList` in lib/scan-worker.js, the
// job the reconcile already uses), and a project whose job is refused is still read here rather than left unnamed, so
// the seed set is unchanged. The `hasLinkedWorktrees` skip stays: it is a directory read, not a spawn.
// lib/tree-seed-list.js is the seam, with a test apiece for the pool, the refusal and the no-pool caller.
async function seedTreeNamesAtBoot({ timeoutMs = 30_000, width = 4 } = {}) {
  const started = Date.now();
  const projects = (registry.projects || []).slice();
  let next = 0;
  let seeded = 0;
  let skipped = 0;
  const lane = async () => {
    while (next < projects.length && Date.now() - started < timeoutMs) {
      const project = projects[next++];
      if (!project?.path) continue;
      // The spawn this project does not need (see hasLinkedWorktrees): its listing would name its own checkout,
      // which seedTreeName refuses, and nothing else. Measured 2026-11-27: the 160-project skip took the sweep
      // from 190 `git worktree list` children to 30, and the sweep seeds the identical record set.
      if (hasLinkedWorktrees(project.path) === false) {
        skipped += 1;
        continue;
      }
      try {
        const trees = await treeListForSeed(project, { pool, listWorktrees: worktreeList });
        for (const t of trees) if (seedTreeName(project, t)) seeded += 1;
      } catch {
        /* no answer from git here: discovery will seed this project's trees on its next listing */
      }
      // A pool job still ends on this loop (the worker's answer lands in a turn of it), and a refusal falls back to
      // a spawn that can hold it for seconds: let a request that arrived during it be answered before the next
      // project's read.
      await yieldToLoop();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(width, projects.length)) }, lane));
  if (seeded) log(`tree-names: ${seeded} tree(s) had no record and now do — their names are fixed from here`);
  else log(`tree-names: ${treeNames.size} tree(s) on record, nothing to seed at boot (${skipped} project(s) hold no worktree)`);
  return seeded;
}

// Started here, before the job store is constructed: a restored run's event can name a tree the moment the store
// loads, and that must not beat the seeding. WorktreeNaming awaits this before it decides anything.
const treeNamesReady = seedTreeNamesAtBoot();

// Where every tree the panel cuts was cut from (lib/parents.js), and the ledger of trees nobody can place. Both are
// read by the /api/state row through the scheduler's scan context, so the board and the steward never disagree.
const parents = new ParentBook({ file: config.parentsFile, onLog: log });
const questions = new Questions({ file: config.stewardQuestionsFile });

descriptions = createDescriptions({
  getConfig: () => config,
  // The RAW maps, not list()/rowsFor(): the earliest brief in a tree needs `prompt` and `startedAt`,
  // which those projections trim on purpose.
  getJobs: () => jobs.jobs,
  getRows: () => store.rows,
  normPathKey,
  snapshot,
  broadcast,
  guard,
  log,
});

// The trees this panel may NAME — a path, a directory name, a branch, a six-hex tag, a thread. Read per question, never
// captured: a rename moves a row and every store that answers a name must see the new one. Shared by the TODO store
// and the release store (lib/worktrees.js), so both resolve a slug against exactly the same list.
function panelTrees() {
  const out = [];
  const seen = new Set();
  for (const p of registry.projects || []) {
    const key = `${p.name}::${normPathKey(p.path)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ project: p.name, path: String(p.path || "").replace(/\\/g, "/"), branch: null });
  }
  for (const [rowKey, row] of store.rows) {
    const project = String(rowKey).split("::")[0];
    const n = `${project}::${normPathKey(row.path)}`;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push({ project, path: String(row.path || "").replace(/\\/g, "/"), branch: row.branch || null });
  }
  return out;
}

// ---- a turn on an existing thread, and the stage timer's wake -------------------------------------------------------
// A reply continues the SAME agent: same thread, same tree, same model, and the same paragraph about where that tree's
// branch goes. The stage timer's wake is that turn too (docs/pipelines.md §6), so both go through this one function —
// a wake that went through a second copy of the reply path would be a turn with a different tree, model or landing
// paragraph than a reader's reply. `{status, body}` is exactly what the route sends.
async function startThreadReply({ thread = "", text = "", displayPrompt = null, origin = null, model = undefined, budget = undefined, maxTurns = undefined, yolo = undefined, attachments = undefined, attachmentBlock = undefined } = {}) {
  const said = String(text || "").trim();
  if (!said) return { status: 400, body: { error: "reply text is required" } };
  const first = jobs.firstOfThread(String(thread || ""));
  if (!first) return { status: 404, body: { error: `unknown thread: ${thread}`, code: "unknown_thread" } };

  // Run where the agent actually is: the tree that agent was created for, and only while that is still a tree of its
  // own. This used to be a `stat(…).isDirectory()` test with a fall back to `first.cwd` — the same dead path — which
  // is how a reply started a run in a released tree whose shell then worked in the PRIMARY checkout (0.62.1 boot: job
  // 5ba56bf1). 409 is the shape the busy-thread refusal already uses: the request is well formed, it just cannot run
  // in that tree. See lib/own-tree.js.
  const tree = await replyTree(first);
  if (!tree.ok) {
    return {
      status: 409,
      body: {
        error: `${first.thread}: ${tree.refusal} — nothing was sent and no run was started. A resume is not a new tree.`,
        code: "tree_released",
        tree: tree.named,
        checkout: tree.instead || tree.outer || null,
      },
    };
  }
  const dir = tree.dir;
  const home = projectOfTree(dir);
  const job = await jobs.create({
    prompt: said,
    displayPrompt: displayPrompt ? String(displayPrompt) : null,
    thread: first.thread,
    reply: true,
    // Set when the panel is delivering subagent results, or when the stage timer's wake caused this turn: the card
    // says what caused it.
    origin,
    resumeDir: dir,
    cwd: dir,
    // A model picked on the card wins; otherwise the thread's own choice, then whatever the first turn used.
    model: model ?? jobs.modelFor(first.thread) ?? first.model,
    // The budget a reply runs under: the one the card stated, else the thread's own (a run started from a row with a
    // budget keeps it across replies), else the panel's default. Read through lib/run-budget.js so a numeric string
    // and a number mean the same thing, and a reply can never run on a different number than the reap judges it by.
    budget: budgetSeconds(budget) ?? budgetSeconds(first.budget) ?? jobs.stallBudgetSeconds,
    maxTurns: maxTurns ?? first.maxTurns,
    yolo: yolo ?? first.yolo,
    // A reply continues the SAME agent, so it keeps the tree that agent was created for — as the CARD's field, so a
    // parent checkout the old attach fallback recorded is not inherited by the reply (lib/job-trees.js).
    ownerPath: filedOwnerPath(first) || null,
    // What the reader attached to this turn, when the PANEL is the one that accepted it (a hold replayed after a
    // restart): the card's chips, and the block the run's input carries. A page-started reply passes neither - its
    // attachment block is already inside `text`, written by the page that owns the chips.
    attachments: Array.isArray(attachments) ? attachments : undefined,
    attachmentBlock: typeof attachmentBlock === "string" ? attachmentBlock : undefined,
    // …and the paragraph about where that tree's branch goes has to quote the policy of ITS project, and its remote,
    // the way the spawn did. A reply that carried neither fell back to the global default and told a worker in a
    // project that ALLOWS pushes that a push "will park and then fail".
    branchPolicy: policyForProjectPath(home?.path || dir, home),
    // …and whether this project's per-remote switch means that paragraph should say the push is not asked about.
    allowPushWithoutAsking: allowPushWithoutAskingForPath(home?.path || dir, home).enabled,
    remote: home?.remote || null,
  });
  // A delivery turn closes the offer on the turn it answers, for every reader and every reload.
  if (origin && origin.fromTurn) jobs.markCollected(origin.fromTurn, job.id);
  // …and the queue row this thread belongs to now names THIS run: a reply is a resume, the same thread carrying a new
  // record, and a row that kept naming the attempt before it would read stale under live work (lib/assistant.js
  // `linkResumedRun`). Best-effort: the run is already accepted, and a queue file that refuses must not fail it.
  try {
    assistant?.linkResumedRun?.(first.thread, job);
  } catch (e) {
    log(`queue resume link failed for ${first.thread}: ${String((e && e.message) || e)}`);
  }
  return { status: 202, body: { job } };
}

// ---- the reader's re-ask of a clarify question they missed ----------------------------------------------------------
// The popup's Re-ask button sends ONE message into the thread that asked, and this is the send. It goes through the
// panel's own thread-send path and through no other: `startThreadReply` for a worker (the same acceptance a reply
// takes - the same tree guard, the same `tree_busy` fence, the same card), and the assistant's own route for an
// assistant's thread (which is what `/api/assistant/say` calls, because that turn needs the scratchpad and the board
// digest). Nothing here starts a fresh session: the whole point of the feature is that the asking thread still holds
// the context the question came out of.
//
// The refusal shapes are the callers' own: `{ok:false, code, error}` plus the HTTP status when the path produced one,
// so the route can answer a conflict for a busy thread and a not-found for a thread that is gone.
async function sendClarifyReask({ entry = null, text = "", thread = "" } = {}) {
  const said = String(text || "");
  const on = String(thread || entry?.thread || "").trim();
  if (!said || !on) return { ok: false, code: "nothing_to_send", error: "there was nothing to send" };
  const origin = {
    kind: "clarify-reask",
    by: "reader",
    clarifyKey: entry?.key ? String(entry.key) : null,
    seq: Number(entry?.seq) || null,
  };
  if (assistant && typeof assistant.isAssistantThread === "function" && assistant.isAssistantThread(on)) {
    try {
      const job = await assistant.say(said, { assistantId: entry?.assistantId || undefined, origin });
      return { ok: true, job, at: new Date().toISOString() };
    } catch (e) {
      return { ok: false, code: (e && e.code) || null, error: String((e && e.message) || e) };
    }
  }
  const out = await startThreadReply({ thread: on, text: said, origin });
  if (out.status >= 200 && out.status < 300) return { ok: true, job: out.body?.job || null, at: new Date().toISOString() };
  return {
    ok: false,
    status: out.status,
    code: out.body?.code || null,
    error: String(out.body?.error || `the panel answered HTTP ${out.status}`),
  };
}

// The Permissions popup's re-ask: ONE turn into the session that asked, through the SAME two doors a clarify re-ask
// uses - the assistant's own route for its thread, `startThreadReply` for a board agent - so nothing here starts a
// turn by a second path. The body is built by the route from the STORED request (lib/permissions-history.js
// `permissionReaskText`), never from the popup's display line. The origin names the record, so the turn is on the
// record as a re-ask rather than as the reader's own send.
async function sendPermissionsReask({ entry = null, text = "", thread = "" } = {}) {
  const said = String(text || "");
  const on = String(thread || entry?.thread || "").trim();
  if (!said || !on) return { ok: false, code: "nothing_to_send", error: "there was nothing to send" };
  const origin = {
    kind: "permissions-reask",
    by: "reader",
    permissionKey: entry?.key ? String(entry.key) : null,
    seq: Number(entry?.seq) || null,
  };
  if (assistant && typeof assistant.isAssistantThread === "function" && assistant.isAssistantThread(on)) {
    try {
      const job = await assistant.say(said, { assistantId: entry?.assistantId || undefined, origin });
      return { ok: true, job, at: new Date().toISOString() };
    } catch (e) {
      return { ok: false, code: (e && e.code) || null, error: String((e && e.message) || e) };
    }
  }
  const out = await startThreadReply({ thread: on, text: said, origin });
  if (out.status >= 200 && out.status < 300) return { ok: true, job: out.body?.job || null, at: new Date().toISOString() };
  return {
    ok: false,
    status: out.status,
    code: out.body?.code || null,
    error: String(out.body?.error || `the panel answered HTTP ${out.status}`),
  };
}

// ---- the page's held reply, made durable ---------------------------------------------------------------
// A reply typed while its agent is still turning is held by the PAGE (public/app.js `state.replyQueue`): a Map in one
// browser tab and nothing else. So a panel restart, a reloaded tab, or the death of the node process the page talks
// to dropped every held entry -- and the attachments it named became files nothing pointed at any more.
//
// The hold is now a record on the panel's own disk (state/held-replies.json, lib/held-replies.js), written BEFORE any
// turn is accepted, and the panel starts it when the thread is free. The acceptance is the SAME one a reader's press
// takes -- `startThreadReply`, with the hold's id carried in `origin.heldId` on the job -- so a replayed hold cannot
// reach a tree by a second path. Two callers can race for one record (the page's drain and this panel's own replay),
// and `claim()` is what makes exactly one of them win.
// The store itself is created above, beside the job store, because the settle hook in its event stream reads it.

// The job that carries this hold's id, if its turn was already accepted. `origin.heldId` is written by the one
// acceptance below and PERSISTED with the job (lib/jobs.js `schedulePersist`), so it is readable after the restart
// this id exists for -- which is what stops a replay from starting a second turn for one hold.
function jobForHeldId(id) {
  const wanted = String(id || "");
  if (!wanted) return null;
  for (const j of jobs.jobs.values()) {
    if (j && j.origin && String(j.origin.heldId || "") === wanted) return j;
  }
  return null;
}

// Said in the run's input when a file the hold named is no longer on disk: the reader's message still goes, and a
// file that vanished between the hold and the turn is named rather than silently missing from the list.
function heldAttachmentNote(paths = []) {
  return paths.map((p) => `Attachment missing: ${p} - the file is no longer in the panel's attachments folder, so this turn was not handed it.`).join("\n\n");
}

// Accept ONE held reply as its turn. Every refusal RELEASES the claim instead of dropping the message: a tree with a
// live run, a released tree, a gateway that will not take the turn -- each is a reason to try again later, and none of
// them is the reader's fault. Returns `{ok, job, gone, why}`.
async function sendHeldReply(entry, { by = "reader" } = {}) {
  const claimed = heldReplies.claim(entry.id);
  if (!claimed) {
    const now = heldReplies.get(entry.id);
    return {
      ok: false,
      state: now?.state || "gone",
      gone: !now || now.state === "sent" || now.state === "cancelled",
      parked: now?.state === "parked",
      why: !now ? "no such held reply" : now.state === "sent" ? `that held reply already started turn ${now.jobId || "(unknown)"}` : `that held reply is ${now.state}`,
    };
  }
  const thread = claimed.thread;
  // WHAT KIND OF MESSAGE this hold carries, from the record the page wrote when it queued it: a clarify re-ask names
  // itself `clarify-reask`, so the turn it starts stays attributable to the record it re-asks. Nothing reads that kind as
  // an answer: a clarify card is answered only by what the store recorded, never by a later turn on its thread. A typed
  // reply has no origin on its record and keeps the held-reply kind this path has always written.
  const heldOrigin = claimed.origin && typeof claimed.origin === "object" ? claimed.origin : null;
  const origin = { kind: String(heldOrigin?.kind || "held-reply"), heldId: claimed.id, by };
  if (heldOrigin?.clarifyKey) origin.clarifyKey = String(heldOrigin.clarifyKey);
  if (Number(heldOrigin?.seq) > 0) origin.seq = Number(heldOrigin.seq);
  // The files the panel STORED are the only ones a turn may be handed, and a path that is gone is named rather than
  // passed on (lib/attachments.js owns the gate and the line shape the page writes).
  const gated = inheritAttachments(claimed.attachments, config.attachmentsDir);
  const present = gated.keep.filter((a) => existsSync(a.path));
  const missing = gated.keep.filter((a) => !existsSync(a.path)).map((a) => a.path);
  const block = [inheritanceBlock(present, gated.dropped, config.attachmentsDir).replace(/^\n\n/, ""), heldAttachmentNote(missing)]
    .filter(Boolean)
    .join("\n\n");
  try {
    if (assistant && assistant.isAssistantThread(thread)) {
      // The assistant's own thread keeps its own acceptance (`say`): the scratchpad and the board digest ride with the
      // turn there, and a plain reply route would start a turn with neither. It gates the files itself.
      if (assistant.assistantLive(assistant.assistantIdForThread(thread))) {
        heldReplies.release(claimed.id, "the assistant is still thinking about the last message; the held reply waits for it");
        return { ok: false, busy: true, why: "the assistant is still thinking about the last message" };
      }
      const job = await assistant.say(claimed.text, {
        assistantId: assistant.assistantIdForThread(thread) || undefined,
        origin,
        attachments: claimed.attachments,
      });
      heldReplies.sent(claimed.id, job?.id);
      log(`held reply ${claimed.id}: started assistant turn ${job?.id} on ${thread}`);
      return { ok: true, job };
    }
    const out = await startThreadReply({
      thread,
      text: claimed.text,
      origin,
      attachments: present,
      attachmentBlock: block ? `\n\n${block}` : "",
    });
    if (out.status !== 202) {
      const why = String(out.body?.error || `the panel answered ${out.status}`);
      // A 404 with `unknown_thread` cannot fix itself: the panel has no job for this thread and nothing creates one.
      // Parking it is what stops the 2s drain retrying the same words for hours (one record did, for 45.9h).
      const permanent = out.body?.code === "unknown_thread";
      const rec = heldReplies.fail(claimed.id, why, { permanent });
      return { ok: false, busy: out.status === 409 && !permanent, why, state: rec?.state || "held", parked: permanent };
    }
    const job = out.body.job;
    heldReplies.sent(claimed.id, job?.id);
    log(`held reply ${claimed.id}: started turn ${job?.id} on ${thread}`);
    return { ok: true, job };
  } catch (e) {
    const why = String((e && e.message) || e);
    const busy = Boolean(e && (e.code === "thread_busy" || e.code === "tree_busy"));
    // A busy thread is not a failure: the hold goes when the turn ends, with no backoff. Anything else backs off.
    const rec = busy ? heldReplies.release(claimed.id, why) : heldReplies.fail(claimed.id, why);
    return { ok: false, busy, why, state: rec?.state || "held" };
  }
}

// One drain pass: the OLDEST hold of each thread that is free, one turn per thread per pass, in arrival order. A
// thread that is still turning holds its head and everything behind it -- one turn at a time is the gateway's own
// rule, and it is what keeps a replay from racing the run it queued behind. Also called after a job settles, so a
// finish starts the next hold without waiting for the clock.
//
// ONE pass at a time, and the flag is cleared from the promise's own settlement rather than from inside the body: a
// body that ends synchronously (every thread busy, which is the normal case behind a live turn) would clear the flag
// BEFORE the assignment below put the settled promise in it, and every later pass would then return that stale
// promise and never run again. That is measured: it is why the first draft of this never started a hold after a
// settle.
let heldDraining = null;
// FROM HERE THE HELD DRAIN IS ARMED (see the `heldDrainReady` declaration above the job stream): every name
// `drainHeldReplies` touches synchronously - the flag, the store, the job stream, the send route - exists by
// this line, so a settle reported from here on drains for real, and the events reported during construction
// were skipped by the gate above rather than failing against a declaration that had not run yet.
heldDrainReady = true;
// The last failure line written for a record. The clock runs every 2s while anything is open, and an unchanged
// reason is not news: without this, one permanently failing record wrote 58,119 lines in a day (measured 2026-11-21).
const heldFailureLogged = new Map();
// Bounded: a record id is unique, so an unbounded map keeps every held-reply failure the process ever logged. The
// value only dedupes the next identical line, so evicting the oldest id costs one repeated line at worst.
const HELD_FAILURE_LOGGED_MAX = 1000;
function rememberHeldFailure(id, reason) {
  if (heldFailureLogged.has(id)) heldFailureLogged.delete(id);
  else if (heldFailureLogged.size >= HELD_FAILURE_LOGGED_MAX) {
    const oldest = heldFailureLogged.keys().next().value;
    if (oldest !== undefined) heldFailureLogged.delete(oldest);
  }
  heldFailureLogged.set(id, reason);
}
function drainHeldReplies({ why = "drain" } = {}) {
  if (heldDraining) return heldDraining;
  const pass = (async () => {
    const started = [];
    const parked = [];
    let failed = null;
    let changed = false;
    const now = Date.now();
    const threads = [];
    for (const r of heldReplies.view().open) if (!threads.includes(r.thread)) threads.push(r.thread);
    for (const thread of threads) {
      const head = heldReplies.openForThread(thread)[0];
      if (!head || head.state !== "held") continue;
      // A transient failure waits out its backoff: the clock keeps running, this record does not.
      if (head.nextTryAt && head.nextTryAt > now) continue;
      // A live run on the thread OR in its tree refuses the turn (lib/jobs.js `busyFor`): the hold keeps its place.
      if (jobs.busyFor(thread).held) continue;
      if (assistant && assistant.isAssistantThread(thread) && assistant.assistantLive(assistant.assistantIdForThread(thread))) continue;
      const out = await sendHeldReply(head, { by: why });
      if (out.ok) {
        started.push({ id: head.id, thread, jobId: out.job?.id || null });
        heldFailureLogged.delete(head.id);
        changed = true;
      } else if (out.state === "parked") {
        // A permanent failure: said once, then never retried. The record keeps the reader's words and the card
        // offers Retry, so parking is not losing it.
        parked.push({ id: head.id, thread, why: out.why || "" });
        rememberHeldFailure(head.id, out.why || "");
        changed = true;
      } else if (out.state === "held") {
        const reason = out.why || "";
        if (heldFailureLogged.get(head.id) !== reason) {
          rememberHeldFailure(head.id, reason);
          failed = { id: head.id, thread, why: reason };
          changed = true;
        }
      }
    }
    if (started.length) {
      log(
        `held replies (${why}): ${started.length} started (${started.map((s) => `${s.id} -> ${s.jobId || "?"}`).join(", ")})`,
      );
    }
    for (const p of parked) log(`held reply ${p.id} parked: ${p.why} — it will not be retried; the card offers Retry`);
    if (failed) log(`held replies (${why}): ${failed.id} kept waiting: ${failed.why}`);
    if (changed) {
      try {
        broadcast({ type: "held-replies", held: heldReplies.view() });
      } catch {
        /* a broadcast is best effort: the page's next snapshot carries the same records */
      }
    }
    return { started, parked, failed };
  })();
  heldDraining = pass;
  // Scheduled after the assignment above, so it cannot run before it. `armHeldDrain` afterwards: the store's open set
  // just changed, and that decides whether the clock should be running at all.
  void pass
    .catch((e) => log(`held replies (${why}) failed: ${String((e && e.message) || e)}`))
    .finally(() => {
      if (heldDraining === pass) heldDraining = null;
      armHeldDrain();
    });
  return pass;
}

// The clock the store needs while it holds anything: one pass every two seconds, and NO timer at all when nothing is
// held -- a panel with a clean store pays nothing for this. The event hook below is the fast door (a turn ending
// starts the hold behind it at once); this is the door for a settle nobody saw, and for the boot that finds a hold
// whose run is long gone.
let heldTimer = null;
function armHeldDrain() {
  const owed = heldReplies.view().open.length > 0;
  if (!owed) {
    if (heldTimer) clearInterval(heldTimer);
    heldTimer = null;
    return;
  }
  if (heldTimer) return;
  heldTimer = setInterval(() => {
    void drainHeldReplies({ why: "the clock" });
  }, 2_000);
  heldTimer.unref?.();
}

// The boot replay, in arrival order: repair the one window a crash can leave (a hold CLAIMED by a process that died
// before the record said sent), then start what can start. A hold whose thread is still turning stays where it is --
// the run it waits on is re-attached by lib/jobs.js exactly as it was before this stored anything, and this pass
// never touches a live card.
function replayHeldReplies() {
  const repaired = heldReplies.reconcile((id) => jobForHeldId(id));
  const open = repaired.view.open;
  if (repaired.changed) {
    log(`held replies: repaired ${repaired.changed} record(s) left by the last process (${open.length} still owed a turn)`);
    // A repair is a record that MOVED - a claim whose turn exists reads `sent` now - and a page that stayed open across
    // the restart still draws its copy on the card until it is told. This is the only transition that settles a record
    // outside a drain pass, so without this broadcast the store says sent and the page says queued until a reload.
    try {
      broadcast({ type: "held-replies", held: repaired.view });
    } catch {
      /* a broadcast is best effort: a page that reconnects reads the same view on its snapshot */
    }
  }
  if (!open.length) return Promise.resolve({ started: [], failed: null });
  armHeldDrain();
  return drainHeldReplies({ why: "boot" });
}

// ---- the stage timer: the host read, the wake, and the one ticker ---------------------------------------------------
// A waiting stage costs a host read and, when there is something to answer, one short turn. Nothing here holds a run
// slot, sleeps or polls in a loop: the record's own `every` (1h → 2h → 4h) is the clock, and a tick that finds no due
// record is one walk of the tree book.

// What the PR says, for one due wait. The PR is found by the branch stored WITH the wait (lib/pipelines.js
// `reviewWaitFor`), through the same index the board's PR cell uses; the state and the comments are the host's own
// answer, normalised to the one observation shape by lib/pipelines.js. Every failure is `{ok:false, why}` — never an
// empty PR, which would read as "nothing arrived" and back a reviewer off for hours on a response we could not parse.
async function readReviewForPipelineWait({ tree, record, stage, wait }) {
  const project = projectOfTree(tree);
  if (!project) return { ok: false, why: `${tree} is not inside a known project, so the PR its branch has cannot be read` };
  const branch = String(wait?.branch || "").trim();
  if (!branch) return { ok: false, why: "the wait record names no branch, so its pull request cannot be found" };
  let pr = null;
  try {
    const index = await prIndex(project, 60, hosts);
    pr = prFor(index, branch, { tip: await jobs.headSha(tree), base: project.mainBranch });
  } catch (error) {
    return { ok: false, why: `the PR list for ${project.name} could not be read (${String((error && error.message) || error)})` };
  }
  if (!pr || pr.number == null) return { ok: false, why: `no pull request for ${branch} in ${project.name}` };

  const listing = prListing(docOf(hosts), project);
  if (!listing.url) return { ok: false, why: listing.why || `host "${project.host || "?"}" has no pull-request endpoint` };
  const coords = listing.coordinates || {};
  // A host that is not answering is not asked (lib/remote-backoff.js); named here so the catch can
  // classify a thrown read against it too.
  let hostId = null;
  try {
    if (listing.transport === "gh") {
      if (!coords.owner || !coords.repo) return { ok: false, why: `gh needs owner and repo coordinates, the host record supplies ${JSON.stringify(coords)}` };
      const { stdout } = await execP(
        "gh",
        ["pr", "view", String(pr.number), "--json", "state,headRefOid,reviewRequests,reviews,comments", "--repo", `${coords.owner}/${coords.repo}`],
        { cwd: project.path, timeout: 30000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      );
      return observeGithubPr(JSON.parse(stdout || "{}"), { number: pr.number });
    }
    const token = listing.tokenEnv ? process.env[listing.tokenEnv] : null;
    if (!token) return { ok: false, why: `no token in ${listing.tokenEnv || "(api.tokenEnv is not set)"} — the pull request cannot be read` };
    // The same hold the PR list keeps: a wait tick against a down host costs nothing instead of two 20 s sockets.
    hostId = listing.id || project.host || null;
    const hold = hostId ? heldBack(hostId) : false;
    if (hold) return { ok: false, why: `host ${hostId} is not answering — its calls are held back for ${Math.max(1, Math.round(hold.ms / 60000))} more min` };
    const values = { base: listing.mapping?.base, projectKey: coords.projectKey, repoSlug: coords.repoSlug, pr: pr.number };
    const base = renderTemplate("{base}/rest/api/1.0/projects/{projectKey}/repos/{repoSlug}/pull-requests/{pr}", values);
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const [recordRes, activitiesRes] = await Promise.all([
      fetch(base, { headers, signal: AbortSignal.timeout(20000) }),
      fetch(`${base}/activities?limit=100`, { headers, signal: AbortSignal.timeout(20000) }),
    ]);
    if (!recordRes.ok) return { ok: false, why: `HTTP ${recordRes.status} from ${base}` };
    if (!activitiesRes.ok) return { ok: false, why: `HTTP ${activitiesRes.status} from ${base}/activities` };
    if (hostId) hostAnswered(hostId);
    return observeBitbucketPr(await recordRes.json(), await activitiesRes.json());
  } catch (error) {
    const why = String((error && error.message) || error);
    if (hostId && looksLikeHostTrouble(why)) hostFailed(hostId, why);
    return { ok: false, why: `the pull request could not be read: ${why}` };
  }
}

// The holes a stage's prompt is rendered with (§1.4, the closed list). Everything here is read from the tree and its
// project; `pr` and `sha` come from the read that caused the advance. `desc`/`ticket` are NOT invented: a stage that
// needs one of them refuses to start (lib/pipelines.js `renderPrompt`) and the log names the hole, which is the rule
// for every rendered prompt in this panel.
function pipelinePromptValues({ tree, record, stage, next, observation, wait }) {
  const project = projectOfTree(tree) || {};
  const listing = project.name ? prListing(docOf(hosts), project) : { id: null };
  return {
    tree,
    branch: String(wait?.branch || "").trim() || null,
    main: project.mainBranch || null,
    project: project.name || null,
    remote: project.remote || null,
    host: listing.id || project.host || null,
    pr: observation?.pr?.number ?? null,
    sha: observation?.pr?.headRefOid || null,
    lastSeen: String(wait?.lastSeen || record?.since || "").trim() || null,
  };
}

// The wake: the reply path above, and a refusal is a value the sweep logs rather than a 500. The turn is marked as
// caused by the stage timer, so a card that seems to answer itself says who did it.
async function wakePipelineThread({ thread, text, displayPrompt, reason }) {
  if (!thread) return { ok: false, code: "no-thread", error: "the wait record names no thread — there is nothing on the board to wake" };
  try {
    const out = await startThreadReply({ thread, text, displayPrompt, origin: { pipelineWait: true, reason: String(reason || "") } });
    if (out.status !== 202) return { ok: false, code: out.body?.code || `http-${out.status}`, error: String(out.body?.error || "") };
    return { ok: true, job: out.body.job };
  } catch (error) {
    return { ok: false, code: "threw", error: String((error && error.message) || error) };
  }
}

// ONE interval for every waiting tree — never one timer per tree, the way the scheduler drives the scans. A minute is
// fine grain: the record's own `every` is the real clock, and a tick that finds nothing is a walk of the tree book. The
// timer is unref'd, so it never keeps the process (or a test) alive on its own.
const PIPELINE_WAIT_TICK_MS = 60 * 1000;
let pipelineWaitTimer = null;
async function tickPipelineWaits({ now = Date.now() } = {}) {
  try {
    const out = await jobs.sweepPipelineWaits({
      now,
      readReview: readReviewForPipelineWait,
      wake: wakePipelineThread,
      promptValues: pipelinePromptValues,
      // The second kind of wait: a stage's own run, held in the book by the cut. The sweep reads the job store and, once
      // the run is no longer live, hands the row to the ONE advance seam — the assistant's pipeline driver, the same one
      // the queue tick runs, so the graph rules (a cap, a gate, a refusal) are never re-implemented here.
      advance: (item) => (assistant && typeof assistant.advancePipelineTree === "function" ? assistant.advancePipelineTree(item.tree) : { ok: false, error: "no pipeline driver is attached — the hold was cleared and nothing advanced" }),
    });
    if (out.checked || out.errors.length) {
      log(
        `pipeline waits: ${out.checked} due — ${out.advanced} advanced, ${out.woke} woke, ${out.held} held, ${out.rescheduled} rescheduled, ${out.closed} closed, ${out.refused} refused` +
          `${out.errors.length ? `, ${out.errors.length} error(s): ${out.errors.map((e) => e.error).join("; ")}` : ""}`,
      );
    }
    return out;
  } catch (error) {
    log(`pipeline wait tick failed: ${String((error && error.message) || error)}`);
    return null;
  }
}

function startPipelineWaitTicker() {
  if (pipelineWaitTimer) return;
  pipelineWaitTimer = setInterval(() => void tickPipelineWaits(), PIPELINE_WAIT_TICK_MS);
  if (typeof pipelineWaitTimer.unref === "function") pipelineWaitTimer.unref();
  log(`pipeline waits: one ticker every ${PIPELINE_WAIT_TICK_MS / 1000}s — a waiting stage costs a host read, never a parked run`);
}

function stopPipelineWaitTicker() {
  if (!pipelineWaitTimer) return;
  clearInterval(pipelineWaitTimer);
  pipelineWaitTimer = null;
}

// ---- the TODO list of each worktree --------------------------------------------------------------------------------
// Written by the assistant (a `TODO <text>` line, normally under the SPAWN that starts the work), kept current by
// every agent in the tree (a run's FINAL message is harvested when it settles), and read by the row. ONE store for
// the whole panel, keyed the way the row already is (`keyOf(project, path)` — `${project}::${path}` in
// public/app.js), and never a file inside the worktree: it is state, not source, and a file in the tree would be git
// noise and a merge conflict. Every writer goes through this one Node process, so the store is its own lock.
const todos = new TodoLists({
  file: config.todosFile,
  log,
  trees: panelTrees,
  // …and the job store, so a THREAD can name its tree (that is how the assistant points a TODO line at a card).
  jobs: () => jobs,
});
// The two writers that need the store: lib/jobs.js prepends the list to a worker's brief and harvests the run's own
// last words; the assistant seeds a tree and keeps the list honest against what a worker actually did.
jobs.todos = todos;
// The parent book: the panel records every tree it cuts (lib/jobs.js), the scheduler hands the answer to each scan so
// the row carries it, and the steward + the UNMERGED chip read it from there.
jobs.parents = parents;
jobs.treeWaits = treeWaits;
scheduler.parents = parents;
if (assistant) {
  assistant.todos = todos;
  // …and the one thing the assistant cannot do itself: tell the page a list moved. The assistant's own TODO lines are
  // applied inside its harvest, which has no SSE handle of its own.
  assistant.todosChanged = broadcastTodos;
}

// ---- what each row's own reconcile found ---------------------------------------------------------------------------
// The journal the row's ⟳ writes: one line per action ("verdict MERGED -> UNMERGED", "0 -> 3 ahead", "1 item looks
// closed"), kept per row beside the stores above. The row's detail reads the newest few from the snapshot, so a click
// leaves a record the reader can come back to instead of a flash that is gone in a second.
const refreshLog = new RefreshJournal({ file: config.refreshFile, log });

// ---- the release requests a finished worker leaves behind ------------------------------------------------------------
// A worker can never remove its own tree: its cwd is inside it, and on Windows an open handle keeps the directory
// busy. So it asks — ONE `RELEASE <tree> | <why it is finished>` line in its FINAL message — and lib/jobs.js records
// the request here as the turn ends, against the tree's row. `sweepReleases()` below is the ONLY thing that acts on
// one, after the run settled, and lib/worktrees.js refuses unless every gate passes on evidence this process measured
// itself (clean tree, PR MERGED, nothing the landed commit does not already contain, no job still holding it). No path
// inside a run reaches the executor, so an agent cannot evict the tree it is standing in.
const releases = new ReleaseRequests({ file: config.releasesFile, log, trees: panelTrees });
jobs.releases = releases;
// The paragraph that tells a worker it MAY ask for its tree (lib/jobs.js RELEASE_BRIEF), handed over only for a
// project whose `releaseWorktrees` is on: telling a worker about a marker the panel would refuse at its first gate is
// a paragraph of noise, and one that reads as an instruction the board will not honour.
jobs.releaseBrief = (opts) => {
  // The board's veto first: with it off no prompt carries the paragraph at all, so a worker is never told about
  // a marker the executor would refuse.
  if (!agentCleanupFrom(config.agentCleanup)) return "";
  const record = (registry.projects || []).find((p) => p.name === opts?.project) || null;
  return releasesEnabled(record) ? RELEASE_BRIEF : "";
};

// ---- the deliverables every agent on this panel handed back ---------------------------------------------------------
// `DELIVER <link|file|image> <target> | <title>` in a run's FINAL message, read at settle by `Jobs.measureTree` via
// `Jobs.harvestDeliverables` (lib/deliverables.js holds the grammar, the store and the cap). Read by the board's
// DELIVERABLES button through the two routes below; the store is handed `panelTrees` for the same reason the TODO and
// release stores are, and here it does one visible thing: a row's project/tree/branch are re-resolved at read time by
// the six-hex tag, so an auto-rename moves the row with the tree instead of leaving it pointing at a name that is gone.
const deliverables = new Deliverables({
  file: config.deliverablesFile,
  log,
  trees: panelTrees,
  // The queues, flattened the way the wave read flattens them: a delivery carries the TASK it was made for
  // (`assistantId#rowId`), and the same list is what the one backfill pass joins old entries against. Read lazily on
  // the store's own schedule, never at boot: a panel with no assistant yet answers an empty list, which files
  // nothing and leaves every entry in the board list.
  tasks: () => queueRows(assistant, typeof assistant?.queueContext === "function" ? assistant.queueContext() : null),
});
jobs.deliverables = deliverables;

// ---- the REVIEW LANE: what a finished run handed back, and whether the reader has checked it ---------------------
// The delivery is inferred at the run's settle from the run's own last words and the row's close reason
// (`Jobs.harvestReview` -> `lib/review-inbox.js`), carried on the row by `withReviews`, and cleared by the reader's
// own Reviewed press. The card that presents a finished result is drawn by the PANEL from this record, never by the
// agent inside the run: an unanswered card costs the run nothing, and the row stays amber and counted. Keyed by the
// tree path alone, so a row that is archived or deleted drops out of the lane with the row.
const reviews = new ReviewInbox({ file: config.reviewsFile, log });
jobs.reviewInbox = reviews;

// ---- the COLLISIONS: two live runs stepping on each other's work ------------------------------------------------
// The store is one record per PAIR of overlapping live trees (lib/collisions.js), with the evidence that produced it
// and the reader's ruling. `withCollisions` carries each tree's own view of those records onto its row (the marker
// names the OTHER tree), and the sweep below is the only writer of new records: it runs over the rows the scanner has
// just written, files the pair into the two assistants' queues, and hands it to the reader on the three conditions in
// lib/collision-flow.js. Nothing here re-reads git - the rows already say what each tree is touching.
const collisions = new CollisionBook({ file: config.collisionsFile, log });
// The harvest at a run's close files a worker's own COLLISION line against its tree (lib/jobs.js), so the book travels
// with the other stores rather than being reachable only from a route.
jobs.collisions = collisions;

// THE OWNER OF A SIDE. A tree the reader handed to another assistant (lib/locks.js) is that assistant's; every other
// tree is Assistant #1's, which is the same default every run on this board has had since before a second assistant
// existed. A stored owner id that no longer exists is not invented onto a queue: it falls back to #1, because a
// collision filed into a retired assistant is a notice nobody reads.
const COLLISION_DEFAULT_OWNER = "assistant-1";
const collisionOwnerOf = (side = {}) => {
  try {
    const project = assistant.projectNameFor(side.path) || null;
    const owned = assistant.ownerOfTree({ path: side.path, project, branch: side.branch });
    if (owned) return owned;
    return assistant.assistantRecord(COLLISION_DEFAULT_OWNER) ? COLLISION_DEFAULT_OWNER : assistant.assistants?.[0]?.id || null;
  } catch {
    return null;
  }
};
const collisionNameOf = (id) => {
  try {
    return assistant.assistantRecord(id)?.name || id || null;
  } catch {
    return id || null;
  }
};
// THE TASK STANDING IN A TREE, for the pair's own record: the queue row whose OWN `worktree` field is that tree, read
// from every assistant's queue - not the branch name the row happened to carry, and not only the assistant the lock
// says owns the tree, because the row that owns a tree can sit in any assistant's queue (a moved task keeps its row
// and takes a new worktree). The record then holds both sides' tasks - id, title, state and whose queue - which is
// what lets the card tell two agents on one piece of work from two agents merely both landing into main.
//
// RAW ROWS, READ ONCE (queue row 1681). The sweep asks two things of a queue row - is this row still open, and does its
// own `worktree` field name that tree - and both are the FILE's fields. A decorated view (`assistant.queueView`) costs a
// `jobs.list()` summary per job, a todo read and two stat calls per row, and an initiatives walk per row, and none of it
// is read here: on the 41-record sweep that decoration was most of the burst. One stat-cached file read per assistant is
// the whole cost, and it is the same file the view reads.
function collisionQueues() {
  const out = [];
  for (const rec of assistant.roster()) {
    try {
      const corner = assistant.queuePathOf(rec);
      if (!corner) continue;
      const view = readQueueFile(corner);
      out.push({ assistantId: rec.id, assistant: rec.name || rec.id, tasks: Array.isArray(view.tasks) ? view.tasks : [] });
    } catch (err) {
      // A queue that cannot be read is said, not silently treated as empty: every side it owns would read "no task
      // row on this tree" and the card would be wrong in the one direction that matters.
      log(`collisions: could not read ${rec.id}'s queue this sweep (${String((err && err.message) || err)}) - its task rows are not named`);
    }
  }
  return out;
}

// THE QUEUE ROWS THE CLEANUP CHIP READS. A task still open (queued, running, ready or parked) holds its worktree
// against cleanup; a done or abandoned row does not, so a completed task no longer blocks its old tree from being
// cleaned. The same raw queue files the collision sweep reads, one stat-cached read per assistant. NULL when any
// queue could not be read: the planner must not claim "no open queue row" it could not see.
function cleanupQueueTasks() {
  try {
    if (!assistant || typeof assistant.roster !== "function") return null;
    const out = [];
    for (const rec of assistant.roster()) {
      try {
        const corner = assistant.queuePathOf(rec);
        if (!corner) continue;
        const view = readQueueFile(corner);
        for (const t of Array.isArray(view.tasks) ? view.tasks : []) {
          if (!t) continue;
          out.push({
            id: t.id != null ? t.id : null,
            state: String(t.state || "").trim().toLowerCase(),
            worktree: t.worktree || null,
            assistantId: rec.id || null,
          });
        }
      } catch (err) {
        log(`cleanup: could not read ${rec.id}'s queue this pass (${String((err && err.message) || err)}) - open queue rows are not named`);
        return null;
      }
    }
    return out;
  } catch (err) {
    log(`cleanup: the queues could not be listed this pass (${String((err && err.message) || err)}) - open queue rows are not named`);
    return null;
  }
}
// THE BRANCH A PROJECT'S WORK LANDS ON, for the landing check: `projects[].mainBranch` when it names one, else the
// first base branch the reader listed (a project laid out env by env has no single main), else `main`. The row's own
// base is preferred over this inside the sweep - a tree cut from `qa` lands on `qa` - so this is only the project-wide
// answer for a side whose row has not been scanned yet.
function collisionMainBranch(name) {
  let record = null;
  try {
    record = (registry.projects || []).find((p) => p && String(p.name || "") === String(name || "")) || null;
  } catch {
    record = null;
  }
  const single = String(record?.mainBranch || "").trim();
  if (single) return single.replace(/^origin\//, "");
  const list = Array.isArray(record?.baseBranches) ? record.baseBranches : [];
  const first = list.map((b) => String((b && b.branch) || b || "").trim()).filter(Boolean)[0];
  return first ? first.replace(/^origin\//, "") : "main";
}
// THE TREES GIT REGISTERS IS NOT A QUESTION THIS FILE ANSWERS (queue row 1824). It used to: one function listed
// `git worktree list` per repository behind a 30 s cache, and a second read that cache for one path. Row 1818 moved the
// question into lib/collision-flow.js (`registeredWorktreeOf`), whose list is invalidated by the sorted names under
// `<repo>/.git/worktrees` and by the tree's own `.git` mtime, and left the composition root's copy wired into the sweep -
// a second cache of one fact, with a staleness rule of its own, reached by nobody. Both functions, the map and its
// inflight map are gone. The sweep asks the flow, and the flow asks git.
// The queues and rows a worker's COLLISION note is resolved against, read at the moment the note is filed: a note that
// names a queue row (#12, or the thread it was carried on) and a note that names this same tree both need the board as
// it stands, not the board as it stood when the panel booted.
jobs.collisionContext = () => {
  let rows = [];
  try {
    rows = rowsWithProject();
  } catch {
    rows = [];
  }
  return { rows, queues: collisionQueues() };
};
// THE SWEEP'S FILING BATCH (queue row 1681). One sweep can file a notice for every pair it sees, and the panel used to
// hand each of those to `assistant.queueMutate("add")` on its own: that door re-reads the queue, rewrites the whole file,
// journals, repaints, decorates the queue for its answer (a `jobs.list()` summary per job, twice per row) and ranks the
// wave suggestion over every queue - all of it per filed row. MEASURED on a 41-record sweep: 82 full `jobs.list()` walks
// and 41 whole-queue rewrites inside one synchronous stretch that held the loop for seconds.
//
// This is the same write, batched: each assistant's queue is read ONCE, `addTask` (the door's own pure operation, with
// the same carried key, the same notice flag and the same words) is applied once per row, and the file is written ONCE.
// The journal gets the same line per row and the repaint is one frame instead of N. Nothing about the ROW changed - same
// id, same fields, same order, same carried key - which is what keeps a second sweep finding its own notices.
//
// It is a DRAFT, not a writer: `file()` answers a task id the way `queueMutate` did, and `flush()` is what touches the
// disk. The sweep's own filing stretch is synchronous from the first `file()` to the flush, so no other task can write
// the queue underneath the draft; a flush that fails drops the filings it could not write (the next sweep re-files them
// rather than leaving a book entry for a notice nobody can see).
function collisionFiler() {
  const drafts = new Map();
  const failed = [];
  const draftOf = (assistantId) => {
    const known = drafts.get(assistantId);
    if (known) return known;
    const rec = assistant.assistantRecord(assistantId);
    if (!rec) return null;
    const file = assistant.queuePathOf(rec);
    const read = readQueueFile(file);
    const draft = { rec, file, tasks: Array.isArray(read.tasks) ? read.tasks.slice() : [], nextId: read.nextId, added: [] };
    drafts.set(assistantId, draft);
    return draft;
  };
  return {
    // The rows this assistant's queue holds AS THIS SWEEP HAS LEFT IT: the file's own rows plus the notices already
    // filed in this pass. That is exactly what a second `queueMutate` would have read, so the carried-key decision
    // (filingKeyFor) answers the same thing it always did.
    rowsOf(assistantId) {
      const draft = draftOf(assistantId);
      return draft ? draft.tasks : null;
    },
    file(payload) {
      if (!payload?.assistantId) return null;
      const draft = draftOf(payload.assistantId);
      if (!draft) return null;
      // THE KEY MOVES ON WHEN ITS ROW IS CLOSED (queue row 1668). `addTask` reuses the row that already carries a filing
      // key, and a CLOSED notice carries its key forever - so a pair detected again after its notice was answered would be
      // handed back the closed row, recorded as already filed, and stood down on the very next sweep. The pair's own key
      // stands while no row carries it, or while the row that does is still open; once that row is closed the key moves
      // to `:2`, `:3`, ... and the live pair gets a notice of its own.
      let key = filingKey("collision", payload.pairKey, payload.assistantId);
      try {
        key = filingKeyFor(
          "collision",
          payload.pairKey,
          payload.assistantId,
          draft.tasks.map((t) => ({ carriedKey: t.carriedKey, open: taskOpen(t.state) })),
        );
      } catch (err) {
        // A queue that cannot be read keeps the plain key: the filing still happens, and the next sweep can correct it.
        log(`collisions: could not read ${payload.assistantId}'s queue before filing (${String((err && err.message) || err)})`);
      }
      const added = addTask(
        draft.tasks,
        { title: payload.title, detail: payload.detail, files: payload.files, project: payload.project, worktree: payload.worktree },
        // ... AS A NOTICE (queue row 1387). The flag is the caller's, exactly like the carried key.
        { by: "panel", at: new Date(), nextId: draft.nextId, carriedKey: key, notice: payload.notice === true },
      );
      if (!added?.task) return null;
      if (added.duplicate) {
        // The row already stands for this pair: nothing is written, and the id it names is the notice this sweep means.
        return { taskId: added.task.id };
      }
      // The write `queueMutate` does after `addTask`: the wave's initiative is resolved on the row (null for a notice,
      // which names no wave), and the row is what the file carries.
      const row = { ...added.task, initiativeId: null };
      draft.tasks = added.tasks.map((t) => (Number(t.id) === Number(row.id) ? row : t));
      draft.nextId = added.nextId;
      draft.added.push(row);
      return { taskId: row.id };
    },
    // ONE write per assistant, the same journal line per filed row, one repaint. Returns the ids the disk now carries.
    flush() {
      const written = [];
      for (const draft of drafts.values()) {
        if (!draft.added.length) continue;
        try {
          // The write itself; the flow's own `collision queue write` phase wraps this call, so it is not measured twice.
          assistant.writeQueue(draft.file, draft.tasks, draft.nextId);
        } catch (err) {
          const why = String((err && err.message) || err);
          log(`collisions: could not write ${draft.rec.id}'s queue for ${draft.added.length} filed notice(s) (${why})`);
          for (const row of draft.added) failed.push({ assistantId: draft.rec.id, taskId: row.id, error: why });
          draft.added = [];
          continue;
        }
        for (const row of draft.added) {
          const title = String(row.title || "");
          const clipped = title.length > 90 ? `${title.slice(0, 89)}\u2026` : title;
          assistant.journalAdd("queue", draft.rec.threadId, `${draft.rec.name}: added #${row.id} ${clipped} \u2014 by panel`);
          written.push({ assistantId: draft.rec.id, taskId: row.id });
        }
        draft.added = [];
        assistant.emit();
      }
      return { written, failed };
    },
  };
}

// THE CLOSE ONE FILED NOTICE OWES (queue row 1668). The sweep decides WHEN (a pair whose every side is settled); this
// performs the writes the queue owns. Two, in this order:
//
//   1. THE TEXT, when the notice named a worktree that is gone: `edit` rewrites the detail with each removed path marked,
//      so a closed row does not keep prose that says a directory is live when it is not. A refusal here is said and the
//      close still happens - the reason carries the evidence either way.
//   2. THE CLOSE: `state` to done with the sentence the sweep built from the settle evidence (the merge commit, or the
//      rows that closed, or the trees that are gone). It goes through the SAME writer the queue tab uses, so the file,
//      the journal and the repaint stay in one place.
function closeCollisionNotice(payload) {
  if (!payload?.assistantId || !payload?.taskId) return { error: "a notice close needs the queue and the row" };
  if (typeof payload.detail === "string" && payload.detail.trim()) {
    try {
      assistant.queueMutate(payload.assistantId, "edit", { id: payload.taskId, detail: payload.detail, reason: payload.reason }, { by: "panel" });
    } catch (err) {
      log(`collisions: could not correct notice #${payload.taskId} in ${payload.assistantId}'s queue (${String((err && err.message) || err)})`);
    }
  }
  const out = assistant.queueMutate(payload.assistantId, "state", { id: payload.taskId, state: "done", reason: payload.reason }, { by: "panel" });
  if (out?.ok) return { ok: true, taskId: out.task?.id ?? payload.taskId, state: out.task?.state || "done" };
  return { error: String(out?.error || "the queue answered nothing") };
}
// The reader's ruling, broadcast: one row into each owning assistant's queue naming the side that goes first. Filed
// once per owner and carried-keyed, so a ruling re-read from the file cannot double-post.
function fileCollisionRuling(record) {
  for (const payload of rulingRowsFor(record, { ownerOf: collisionOwnerOf, nameOf: collisionNameOf, project: record.project })) {
    if (!payload.assistantId) continue;
    try {
      assistant.queueMutate(
        payload.assistantId,
        "add",
        { title: payload.title, detail: payload.detail, files: payload.files, project: payload.project, worktree: payload.worktree },
        { by: "panel", carriedKey: filingKey("collision-rule", payload.pairKey, payload.assistantId), notice: payload.notice === true },
      );
    } catch (err) {
      log(`collisions: could not file the ruling into ${payload.assistantId}'s queue (${String((err && err.message) || err)})`);
    }
  }
}

// ONE SWEEP, over the rows the scanner already wrote. It files, checks stand-downs, asks git which side can go first
// (lib/collision-merge.js, one probe per un-settled pair) and hands over only the pairs git cannot order. The book is
// written only when something moved - an unchanged board must not rewrite a file every tick.
let collisionSweepCount = 0;
let collisionSweepLastAt = 0;
let collisionSweepPromise = null;
let lastCollisionsJson = null;
async function sweepCollisionsNow() {
  if (collisionSweepPromise) return collisionSweepPromise;
  collisionSweepPromise = (async () => {
    if (lastCollisionsJson === null) lastCollisionsJson = JSON.stringify(collisions.all());
    let report = null;
    try {
    // A NAMED BREADCRUMB FOR THE SWEEP'S OWN BURST (queue row 1661). The sweep's synchronous part - every queue read,
    // the row detection, one queue write per filed row, the initiatives/stat walk behind the wave suggestion - never
    // passed through a phase wrapper, and a hold it caused read `idle` with nothing named. The mark does not claim the
    // sweep was measured; it names the operation a hold began inside, which is what a reader needs first.
    syncTiming.mark("collision sweep");
    // THE ONE FILING BATCH FOR THIS SWEEP (queue row 1681): every notice the sweep files lands in a draft, and the queue
    // files are written once each instead of once per row. See `collisionFiler` above.
    const filer = collisionFiler();
    // Every assistant's queue, read ONCE for this sweep: each side's task is resolved out of these rows by the row's
    // own `worktree` field (lib/collisions.js `owningTaskFor`), which is the fact a spawn wrote - never a branch name.
    // The rows are the FILE's own (no decorated view): the two questions the sweep asks of a task are `state` and
    // `worktree`, and a `jobs.list()` summary per job is not one of them (row 1681).
    const queues = syncTiming.measure("collision queues", () => collisionQueues());
    report = await sweepCollisions({
      rows: syncTiming.measure("collision rows", () => rowsWithProject()),
      book: collisions,
      ownerOf: collisionOwnerOf,
      nameOf: collisionNameOf,
      taskFor: (row) => owningTaskFor(row?.path, queues),
      tasksFor: (id) => {
        try {
          // THE SWEEP'S OWN QUEUES FIRST: they are already read, and a filing this pass has not been written yet. A
          // queue the read above failed for is read again here, so an unreadable file is still said by the sweep.
          const known = queues.find((q) => String(q.assistantId) === String(id));
          if (known) return known.tasks || [];
          return assistant.queueView(id)?.tasks || [];
        } catch {
          return [];
        }
      },
      // THE FILING BATCH (queue row 1681): `fileQueue` drafts a row and answers its id, `flushQueue` is the ONE write per
      // assistant's queue. Called by the flow at the end of its filing stretch, so the row ids it recorded are on disk
      // before anything reads them again.
      fileQueue: (payload) => filer.file(payload),
      flushQueue: () => filer.flush(),
      // THE NOTICE'S CLOSE (queue row 1668): a notice whose pair has SETTLED is closed by the sweep that saw the
      // settle, with the evidence in its reason. The write itself is the queue's, in `closeCollisionNotice` above.
      closeQueue: closeCollisionNotice,
      // EVERY STRETCH THAT CAN HOLD THE LOOP NAMES ITSELF (queue row 1681). The sweep runs as one synchronous design -
      // detection, the pair loop, the filings, the git probes - and a hold it causes used to read `no synchronous
      // phase` with only a bare mark before it. These wrap the units, so the hold finder can name what held the loop.
      measure: (name, fn) => syncTiming.measure(name, fn),
      // THE MERGE QUESTION, on the panel's own tick: merge-tree in both directions against the pair's two tips, in the
      // object database. No checkout, no model, no worker turn. The ASYNC twin (queue row 1715): the sweep awaits it,
      // so git runs off the panel's thread and the phase it is wrapped in (`collision merge probe`) has a name.
      probeMerge: (pair) => probePairMergeAsync(pair),
      // THE TWO FACTS A REPORT OWES ITS READER, measured here because only the panel can ask git: the files both
      // branches changed against their merge base, and whether a side's tip has already been carried into main by a
      // landing LATER than the report. Neither is a claim the worker makes; both are git's answer, stamped with the
      // tips they were read at. The evidence probe is the ASYNC twin (queue row 1691): it was the last synchronous git
      // call inside the sweep's hold, and the sweep awaits it like any other promise.
      probeShared: (pair) => probeSharedFilesAsync(pair),
      probeLanded: (side, opts) => probeLanded(side, opts),
      mainFor: (name) => collisionMainBranch(name),

      // THE ABSENCE QUESTION: is every side of a record waiting on the reader still a tree on this disk? A record
      // whose trees are all gone leaves the count by itself (lib/collision-flow.js step 3b), so the badge cannot
      // outlive the work it was about.
      treeExists: (treePath) => existsSync(treePath),
      // ... AND WHETHER GIT STILL REGISTERS IT IS THE FLOW'S OWN QUESTION (queue row 1824). It used to be wired from
      // here, as a one-path read over this file's own 30 s list. The flow reads the list itself now
      // (`registeredWorktreeOf`), so the door is left unwired - a path the flow cannot name a repository for answers
      // `null` ("not asked"), and a record is never closed on a question nobody put to git.
      // THE VERSION LINE: two landings claiming the next patch above main share package.json and nothing else. That is a
      // land order the land step settles, not a file fight, so the sweep names it and asks nobody.
      probeVersionOnly: (pair) => probeVersionOnlyAsync(pair),
    });
  } catch (err) {
    log(`collisions: the sweep failed (${String((err && err.message) || err)})`);
    return null;
  }
  collisionSweepCount += 1;
  collisionSweepLastAt = Date.now();
  const after = JSON.stringify(collisions.all());
  const moved = after !== lastCollisionsJson;
  lastCollisionsJson = after;
  if (moved) collisions.save();
  // AN AUTOMATIC RULING TAKES EFFECT THROUGH THE SAME RULED ROW a reader's ruling broadcasts: the row is what both
  // assistants read, so it is filed here, after the pure sweep, tagged automatic by `rulingRowsFor`.
  for (const settled of report.settled || []) {
    const record = collisions.get(settled.pairKey);
    if (record?.ruling?.auto) fileCollisionRuling(record);
  }
  if (
    moved &&
    (report.filed.length ||
      report.settled.length ||
      report.escalated.length ||
      report.stoodDown.length ||
      (report.landOrder || []).length ||
      (report.landOrderWithdrawn || []).length)
  )
    broadcastSnapshot();
  return report;
  })().finally(() => {
    collisionSweepPromise = null;
  });
  return collisionSweepPromise;
}
// The sweep's clock. Ten seconds is a scan or two on a busy board and nothing on a quiet one, and the route can ask for
// one NOW (POST /api/collisions {op:"sweep"}) so a reader or a proof never waits for the tick.
const collisionSweepTimer = setInterval(() => {
  if (collisionSweepPromise) return;
  // The sweep is async now (its landing probe runs git off the loop), so a rejection has to be caught on the promise:
  // a try/catch around the call would only catch a synchronous throw and leave the rest unhandled.
  void sweepCollisionsNow().catch((e) => log(`collision sweep failed: ${String((e && e.message) || e)}`));
}, 10_000);
if (typeof collisionSweepTimer.unref === "function") collisionSweepTimer.unref();
// The route the mount table above resolves: the read, the ask, the ruling, and an on-demand sweep.
collisionsHandle = createCollisionsRoutes({
  book: collisions,
  getConfig: () => config,
  sweep: () => sweepCollisionsNow(),
  fileRuling: (record) => fileCollisionRuling(record),
  refresh: () => broadcastSnapshot(),
  sendJson,
  readBody,
  authorised,
  log,
});
// One SSE frame when a delivery lands, so a second tab's count moves without waiting for the next scan. The frame is
// a hint only - the page re-reads the snapshot - and it is wired here so the store never learns what a socket is.
reviews.onChange = (entry) => broadcast({ type: "review", path: entry?.path || null, at: entry?.at || null });
// One SSE frame per delivery, so a list open in another tab (or this one) gains its row without a reload. The frame is
// a summary only — the page re-reads the store — and it is wired here so the store never learns what a socket is.
deliverables.onChange = (entry) =>
  broadcast({ type: "deliverable", seq: entry.seq, kind: entry.kind, title: entry.title, at: entry.at });

// ---- what a deliverable's Open control can open, and as what ----------------------------------------------------
// One classification, decided HERE and used by both routes, so the page and the server cannot disagree about what a
// click means:
//
//   link           → the URL. A tab in the reader's own browser: the panel never fetches it, never asks whether it
//                    answered, and never launches a browser for it. `chromeFor` is reached only when the page reports
//                    that the tab was blocked — the one host the panel still acts for.
//   served path    → a file under this panel's `public/`, which HAS a URL on the panel. Also a tab.
//   file in a repo → no URL at all, so the browser cannot render it: the existing route hands it to the OS default
//                    handler, which is the opener it has always used.
//   nothing else   → refused, and the reason is said on the card. No second route, no second opener.
//
// `href` is the one field the page needs: the tab's URL, or null when there is no tab. No path is ever turned into a
// URL on the page, and the page never sends a path back.
function deliverableHref(entry) {
  if (!entry || !entry.target) return null;
  if (entry.kind === "link") {
    try {
      const url = new URL(String(entry.target));
      return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
    } catch {
      return null;
    }
  }
  const abs = path.resolve(String(entry.target));
  const rel = path.relative(PUBLIC_DIR, abs);
  // `..` out of the served root, or the root itself, is not a URL of ours. The file is stat'ed HERE as well: a
  // served file that is gone must not become a tab to a 404 — the route's own 404 sentence is what the card shows.
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  try {
    if (!statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  return `/${rel.split(path.sep).map(encodeURIComponent).join("/")}`;
}

// The repository a delivered file belongs to: the TREE the store recorded for it, which is the checkout the panel
// measured when the run settled, and the same base `resolveTarget` resolved a relative target against. A path outside
// it is refused — a deliverable is the file an agent put in its own tree, never an arbitrary file on the machine.
// A record with no tree (older than the field, or hand-written) falls back to the nearest checkout above the file;
// a worktree carries a `.git` FILE and a clone a `.git` DIRECTORY, and both are a repo.
function deliverableRepoRoot(entry) {
  const tree = String((entry && entry.treePath) || "").replace(/\/+$/, "");
  if (tree) return tree;
  let dir = path.dirname(String((entry && entry.target) || ""));
  for (;;) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// Is `target` the root or under it? The comparison itself lives in lib/deliverables.js `rootAdmitting` now: the
// append door and this Open route have to agree on which root admits a file, and one rule with two callers is the only
// way a row the store accepted can be a row this route opens. That is also why `insideRepo` is gone rather than kept
// beside it - a second comparison that only this file used was a second answer waiting to drift.

// The browser this machine is registered to use for a web page, asked at most once a minute: the answer comes from a
// `reg.exe` read (lib/open-url.js `resolveDefaultBrowser`), and the clarify card asks for the NAME on every boot while
// a reader may click four file links in a row. `browser` is "" when nothing resolves, which the card says as "your
// browser" - the ladder then still opens the file, through rundll32 or explorer.exe.
let defaultBrowserCache = { at: 0, value: null };
async function defaultBrowserName() {
  if (defaultBrowserCache.value && Date.now() - defaultBrowserCache.at < 60_000) return defaultBrowserCache.value;
  let found = null;
  try {
    found = resolveDefaultBrowser();
  } catch {
    /* a registry that cannot be read names no browser, which is the answer */
  }
  const value = { browser: browserLabel(found?.bin), progId: found?.progId || null, bin: found?.bin || null };
  defaultBrowserCache = { at: Date.now(), value };
  return value;
}
// One sentence for a console line: whitespace collapsed, and cut where the panel always cuts (a trailing ellipsis, so
// a truncated sentence never reads as a finished one).
const oneLine = (s, n = 200) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// What the row carries: the tree, when it was asked for, by which run, why, and the executor's answer — `removed`, or
// `refused: <the gate that said no>`. A tree nobody has asked about carries no `release` field at all.
function withReleases(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const rec = releases.forRow(project.name, row.path);
      if (!rec) {
        delete row.release;
        continue;
      }
      row.release = rec;
    }
  }
  return snap;
}

// The executor's clock. One pass at a time, a pass shortly after any turn settles, and a slow tick for a request that
// arrived while the panel was busy — a `removed` or `refused:` outcome is final, so a pass only ever looks at requests
// nothing has answered yet. The gates come first, so a request with the project's switch off is refused here and
// nothing on disk is touched.
let releaseSweepBusy = false;
async function sweepReleases(reason = "tick") {
  if (releaseSweepBusy) return [];
  const pending = releases.pending();
  if (!pending.length) return [];
  releaseSweepBusy = true;
  const done = [];
  try {
    for (const request of pending) {
      const project = scheduler.getProjects().find((p) => p.name === request.project) || projectOfTree(request.path);
      if (!project) {
        releases.finish(request.key, { outcome: `refused: no project owns ${request.path}` });
        done.push({ request, outcome: `refused: no project owns ${request.path}` });
        continue;
      }
      const row = scheduler.store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(request.path)) || null;
      let out = null;
      try {
        out = await releaseWorktree({ project, request, row, jobs, locks, log, cleanup: config.agentCleanup });
      } catch (e) {
        out = { ok: false, outcome: `refused: the executor failed — ${String((e && e.message) || e)}`, detail: "", steps: [] };
      }
      releases.finish(request.key, { outcome: out.outcome, detail: out.detail, steps: out.steps });
      // One line on the card that asked, so the sentence outlives the row it was written on. `panel:` is the panel's
      // own voice in the console, next to the `⇢ RELEASE requested` line the request left there.
      const asked = request.runId ? jobs.get(request.runId) : null;
      if (asked) {
        jobs.push(asked, {
          kind: out.ok ? "dim" : "raw",
          text: `panel: release of ${request.path} — ${out.outcome}${out.detail && !out.ok ? ` (${oneLine(out.detail, 200)})` : ""}`,
        });
        jobs.emit(asked);
      }
      done.push({ request, outcome: out.outcome, ok: Boolean(out.ok) });
      log(`release ${request.path}: ${out.outcome}${reason ? ` (${reason})` : ""}`);
    }
  } finally {
    releaseSweepBusy = false;
    if (done.length) {
      broadcastSnapshot();
      for (const item of done) {
        // The row of a removed tree is left for the next scan to drop (it drops a row whose folder is gone); a refusal
        // keeps its row, because that row is where the reader reads why.
        if (item.ok) log(`release ${item.request.path}: the row goes on the next scan`);
      }
    }
  }
  return done;
}

// The hook the job stream calls, collapsed into one pass per couple of seconds: a turn emits many events and only the
// settle matters.
let releaseSweepTimer = null;
scheduleReleaseSweep = (delayMs = 2000) => {
  if (releaseSweepTimer) return;
  releaseSweepTimer = setTimeout(() => {
    releaseSweepTimer = null;
    void sweepReleases("turn settled").catch(() => {});
  }, Math.max(0, Number(delayMs) || 0));
  if (releaseSweepTimer.unref) releaseSweepTimer.unref();
};

// What the row's own ⟳ found last time travels with the snapshot too, newest first: a click's record is read from here,
// so a reload comes back to the same journal instead of losing it with the page.
function withRefreshJournal(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const key = store.rowKey(project.name, row.path);
      const lines = refreshLog.recent(key, REFRESH_LINES_SHOWN);
      if (!lines.length) delete row.refreshJournal;
      else row.refreshJournal = lines;
    }
  }
  return snap;
}

// The list travels with the snapshot the way a description does, but only its CHEAP HALF (queue row 1300). The row
// draws the counts and the OLDEST open item - one line, folded - and it is the unfolded strip that reads the items and
// the journal. Sending both copies put 1,059,832 bytes of items and 516,633 bytes of journal on every poll of a 7.4 MB
// payload (measured on the live panel before this cut, 497 lists over 699 worktrees), so the snapshot carries the
// summary and the two lengths, and GET /api/todos?project=&path= answers the list itself when a strip is unfolded.
// A tree with no list carries no `todo` field at all, so the section is simply absent rather than an empty box.
//
// ONE SLICE AT A TIME (queue row 1655). This pass is a generator, not a plain function: on the landing's own arm it was
// ONE synchronous 587 ms p50 / 1,181 ms p95 turn over every tree, 80 to 90 percent of the core construction, and a
// yield BETWEEN two decorators can never bound a loop that lives inside one of them. It now yields after each project
// and every TODOS_SLICE_ROWS trees; `drainStep` runs it to the end where the caller cannot await, and `drainStepAsync`
// hands the loop back between slices where it can. The fleet is resolved through ONE index built per pass
// (todos.treeIndex) instead of treeFor asking the provider for the whole fleet once per row - that walk, not the lists
// themselves, is what the 587 ms was made of.
const TODOS_SLICE_ROWS = 100;
function* withTodos(snap) {
  const index = todos.treeIndex();
  let rowsSinceYield = 0;
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const rec = todos.forRow(project.name, row.path, { index });
      if (!rec) {
        delete row.todo;
      } else {
        row.todo = todoRow(rec);
      }
      rowsSinceYield += 1;
      if (rowsSinceYield >= TODOS_SLICE_ROWS) {
        rowsSinceYield = 0;
        yield snap;
      }
    }
    rowsSinceYield = 0;
    yield snap;
  }
}

// What a row keeps of its list: everything but the items and the journal, with their lengths said out loud so a page
// that has not unfolded the strip can still say how much it is not drawing. `itemsOmitted` is what the unfolded read
// will bring; `journalOmitted` is the same for the journal lines.
//
// `sig` is the strip's freshness key: the counts and the oldest open item's own stamp, which every save moves (an add
// raises the total, a DONE/DOING/DROP moves a count or the oldest id, an edit moves the item's `at`). A page that has
// unfolded the strip compares the sig it read the list at against this one, so a list that moved under an open strip is
// read again instead of being drawn as if nothing had.
function todoRow(rec) {
  if (!rec || typeof rec !== "object") return rec;
  const { items = [], journal = [], ...rest } = rec;
  const oldest = rec.oldest || null;
  const sig = [rec.total, rec.done, rec.dropped, rec.doing, oldest ? `${oldest.id}:${oldest.status}:${oldest.at || ""}` : "-"].join("|");
  return { ...rest, itemsOmitted: items.length, journalOmitted: journal.length, sig };
}

// The review lane travels with the snapshot the same way: the row carries its delivery - summary, report path,
// next steps - and whether it is still awaiting a check. A tree with no delivery carries no `review` field at all,
// so the marker and the card are simply absent rather than an empty box, and a row that was archived or deleted
// never gets one because it is not in this list to decorate.
function withReviews(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const rec = reviews.forRow(project.name, row.path);
      if (!rec) {
        delete row.review;
        continue;
      }
      row.review = rec;
    }
  }
  return snap;
}

// The collision records travel with the snapshot the way a review does, and for the same reason: the marker and the
// Human button's collision stop are drawn from the row. Each row carries its OWN view of every pair it is in - with the
// OTHER tree's name, the shared paths and the branch relation - so a row can always say who it is colliding with. A
// row in no collision carries no `collisions` field at all, so nothing draws an empty marker. `rowExtras` overlays the
// same list on a per-row SSE frame, because a frame REPLACES the page's row object wholesale.
//
// `collisionHistory` is the same view of the records a LANDING has superseded: the live lane drops them (they are not
// a decision any more, and the chip's open count must not count them), and the card keeps them under a history heading
// naming the commit that ended the pair. A row that has only history still carries the field, so its chip can open the
// card and read why the collision is over instead of the card vanishing as if it had never happened.
function withCollisions(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const list = collisions.forTree(row.path);
      if (list.length) row.collisions = list;
      else delete row.collisions;
      const history = collisions.historyFor(row.path);
      if (history.length) row.collisionHistory = history;
      else delete row.collisionHistory;
    }
  }
  return snap;
}

// The row's own answer, for the two routes below: the same shape `withReviews` puts on the snapshot, so a button
// that presses and a page that reloads paint the identical card.
function reviewRow(project, treePath) {
  const rec = reviews.forRow(project, treePath);
  if (!rec) return null;
  return { ...rec, project: rec.project || project || null };
}

// A delivery is a row: the same full snapshot the TODO harvest sends, so the marker and the header count repaint
// without waiting for the next scan. A REMOVAL (a reviewed press) also takes the row out of the rotation, and the
// page's own list is rebuilt from this snapshot.
function broadcastReviews() {
  broadcastSnapshot();
}

// A list that changed is a row that changed: the same full snapshot the description harvest sends, so the strip
// repaints without waiting for the next scan to happen to mention that row.
function broadcastTodos() {
  broadcastSnapshot();
}

// What the page says after a reader's own press. It names the item and the id, because the id is what the assistant
// and every worker are told to write, and a press that says nothing is a press the reader cannot trust.
function todoSay(op, item) {
  if (!item) return null;
  const id = `#${item.id}`;
  if (op === "add") return `added ${id}: ${item.text}`;
  if (op === "edit") return `${id} rewritten`;
  if (op === "note") return item.note ? `${id} note saved` : `${id} note cleared`;
  if (op === "files") return `${id} files ${item.files?.length ? `set to ${item.files.join(", ")}` : "cleared"}`;
  if (item.status === "done") return `${id} done`;
  if (item.status === "dropped") return `${id} dropped`;
  if (item.status === "doing") return `${id} claimed — doing`;
  return `${id} reopened`;
}

// The two events that can add what a harvest needs — a row written by a scan, a job arriving or changing — plus one
// pass at boot, because a panel started over a store whose trees were all scanned long ago has no row event coming.
store.onEvent((evt) => {
  if (evt?.type === "row") descriptions.harvest();
  // THE LANE'S ONE REMOVAL. A `drop` is the store SAYING a row stopped being a row: its tree went, or its project left
  // the board. That is the only moment a delivery can be known to have nowhere to sit, so it is the only moment one is
  // deleted. A sweep over "the rows visible right now" would not be safe: a scan emits partial sets while it walks,
  // and deleting against one of those would throw away the delivery the reader is coming back for.
  if (evt?.type === "drop" && reviews.forget({ project: evt.project, path: evt.path }).removed) broadcastSnapshot();
});
descriptions.harvest(2500);

// THE LANE'S HOUSEKEEPING is the `drop` handler just above: one verb, one row, at the moment the store says the row is
// gone. There is no sweep, because a sweep needs a COMPLETE row set and the scan only ever offers partial ones.

function worktreeDirName(name, tag) {
  // The same rule the cut uses (lib/tree-slug.js): whole words, cut between them. An empty name still yields an
  // empty directory name, which the callers read as "nothing to rename to".
  const slug = String(name ?? "").trim() ? treeSlug(name) : "";
  return slug ? `${slug}-${tag}` : "";
}

// The main checkout of a repository is the one whose git dir IS the repository (`.git`), not a link into another
// tree's (`.git/worktrees/<name>`). Asked of git rather than inferred from a path, so a checkout reached by a
// different spelling, or a project whose registry path is not the top of the repo, is still recognised as main.
async function isMainCheckout(dir) {
  const gitDir = await execP("git", ["-C", dir, "rev-parse", "--absolute-git-dir"], { timeout: 20_000, windowsHide: true })
    .then((r) => String(r.stdout || "").trim())
    .catch(() => "");
  return Boolean(gitDir) && normPathKey(path.dirname(gitDir)) === normPathKey(dir);
}

async function renameWorktree({ projectName, target, name, by = null, how = null, once = false, run = null }) {
  const project = scheduler.getProjects().find((p) => p.name === projectName);
  if (!project) return { error: `unknown project: ${projectName}`, status: 404 };
  const oldPath = path.resolve(String(target || ""));
  // The project's own checkout is the parent of every tree cut from it and its name is the folder's name: renaming it
  // would rename the project itself. Matched the way every other path comparison here is (case- and slash-insensitive,
  // because the page, the registry and a scan spell the same directory differently), and again against git so a
  // checkout reached by another spelling still cannot be moved.
  if (normPathKey(oldPath) === normPathKey(project.path) || (await isMainCheckout(oldPath))) {
    return { error: "that is the project's own checkout, not a worktree — its name is the project folder's", status: 400 };
  }
  const row = scheduler.store.rowsFor(projectName).find((r) => path.resolve(r.path) === oldPath);
  if (!row) return { error: `not a worktree row of ${projectName}: ${oldPath}`, status: 404 };
  // A rename keys the naming ledger on the six-hex tag and keeps that tag as the one part of the name it does not
  // rebuild, so a directory carrying none has no identity to rename by — lib/tree-names.js `renameRefusal` has the
  // full reason. Refused here, before anything is claimed or moved, for the automatic half and the deliberate one
  // alike. The old code invented a tag for a bare name, which gave the tree a second identity and a ledger record
  // keyed on a path the rename then moved out from under itself.
  const refusal = renameRefusal(oldPath);
  if (refusal) return { error: refusal, status: 400 };
  const base = path.basename(oldPath);
  // Keep the six-hex tag: it is what tells two trees named alike apart, and it makes a repeated rename a no-op
  // instead of a second suffix. `tagOf` also reads a directory that IS six hex, which is the tag being named.
  const tag = tagOf(base);
  // The tag is also the tree's identity for the naming ledger, and it is the same key before and after a rename —
  // which is exactly what the old in-memory Set of paths could not say, its key going stale the moment the first
  // rename landed. This is the automatic path asking (`once`), so the LEDGER decides: only the run that cut this tree
  // may give it its one name, only until one lands, and a tree that was seeded (found, not cut) or already named has
  // an entry that can never qualify. `job.existing` is never consulted — a flag set wrong is how a tree the reader
  // considers fixed got moved.
  const key = treeKey({ project: projectName, path: oldPath });
  if (once) {
    const named = treeNames.get(key);
    const refusal = autoNameRefusal(named, run);
    if (refusal) {
      return {
        ok: true,
        unchanged: true,
        skipped: refusal,
        named,
        path: oldPath.replace(/\\/g, "/"),
        branch: row.branch || null,
        jobs: 0,
      };
    }
  }
  // ---- the name belongs to the work once there is work --------------------------------------------
  // A tree is named BEFORE its work exists, and that is a rule now rather than a hope. Two gates, both read from git
  // rather than from the store (the store is a scan behind, and a rename is the irreversible half of this):
  //
  //   * the branch is published — it exists on the project's remote. A remote branch and any PR are keyed on the
  //     name, so moving it silently detaches the row from both. Refused even for the row's ✎; the reader can
  //     still rename it themselves.
  //   * the automatic half (`once`) stops at the branch's first own commit. Measured on this board: one tree's
  //     rename landed 95 seconds AFTER its second commit, leaving a directory named one thing and a branch named
  //     another, and 12 of 180 rows sit in that split state. After the first commit the name is part of the work.
  const branchNow = await execP("git", ["-C", oldPath, "symbolic-ref", "--short", "HEAD"], { timeout: 20_000, windowsHide: true })
    .then((r) => String(r.stdout || "").trim())
    .catch(() => "");
  if (project.remote && branchNow) {
    const published = await execP("git", ["-C", project.path, "rev-parse", "--verify", "--quiet", `refs/remotes/${project.remote}/${branchNow}`], { timeout: 20_000, windowsHide: true })
      .then((r) => Boolean(String(r.stdout || "").trim()))
      .catch(() => false);
    if (published) {
      return {
        error: `${branchNow} is already on the remote (${project.remote}/${branchNow}) — its name is published, so the panel will not move it. Rename it yourself with \`git branch -m\` if it really has to change.`,
        status: 409,
      };
    }
  }
  if (once && branchNow) {
    const baseRef = project.remote ? `${project.remote}/${project.mainBranch}` : project.mainBranch || null;
    const ahead = baseRef
      ? await execP("git", ["-C", oldPath, "rev-list", "--count", `${baseRef}..HEAD`], { timeout: 30_000, windowsHide: true })
          .then((r) => Number.parseInt(String(r.stdout || "").trim(), 10))
          .catch(() => Number.NaN)
      : Number.NaN;
    // Unknown is not zero: a branch whose base cannot be read is one the panel cannot prove is empty.
    if (!Number.isFinite(ahead) || ahead > 0) {
      const why = Number.isFinite(ahead)
        ? `the branch already carries ${ahead} commit${ahead === 1 ? "" : "s"} of its own`
        : "the branch's base could not be read, so it cannot be proved to carry no work";
      // Written down, not merely returned: the sweeper asks again after every restart, and a tree this rule spared
      // must not be offered a new name each time. `skipped` keeps it off the board's `named` line — the tree was not
      // renamed, so it must not claim it was (`withTreeNames`).
      const skippedRec = treeNames.record(key, {
        name: base,
        dir: base,
        branch: branchNow,
        tag,
        by: by || "the panel",
        how: `${why} — the name stays`,
        at: new Date().toISOString(),
        skipped: true,
        claimedOnly: false,
        from: base,
      });
      log(`naming ${oldPath}: refused — ${why}; a tree is named before its work is committed, not after`);
      return {
        ok: true,
        unchanged: true,
        skipped: `${why} — a tree is named before its work is committed, not after`,
        named: skippedRec,
        path: oldPath.replace(/\\/g, "/"),
        branch: branchNow,
        jobs: 0,
      };
    }
  }
  const wanted = String(name || "").trim().replace(new RegExp(`-${tag}$`, "i"), "");
  const dirName = worktreeDirName(wanted, tag);
  if (!dirName) return { error: "a name is required", status: 400 };
  const newPath = path.join(project.path, ".worktrees", dirName);
  if (path.resolve(newPath) === oldPath) {
    // Already called that, so there is nothing to move — but the name still has to be settled here, or the automatic
    // half would keep trying the same rename for the rest of the tree's life. Written through settle() so the entry
    // stops being "a cut tree waiting for its one name" whatever it was before.
    const named = treeNames.settle(key, {
      name: dirName,
      dir: dirName,
      branch: row.branch || null,
      tag,
      by: by || "the panel",
      how: how || "already its name",
      at: new Date().toISOString(),
    });
    return { ok: true, unchanged: true, path: oldPath.replace(/\\/g, "/"), branch: row.branch || null, jobs: 0, named };
  }
  const taken = await stat(newPath)
    .then((s) => s.isDirectory())
    .catch(() => false);
  if (taken) {
    // The automatic half spends its one chance HERE rather than trying the same taken name on every later event: the
    // tree is settled under the name it already has, and the row says why. The reader's own rename does not settle
    // anything — a 409 leaves the tree exactly as eligible as it was, and it stays that way until it is renamed.
    if (once) {
      const named = treeNames.settle(key, {
        name: base,
        dir: base,
        branch: row.branch || null,
        tag,
        by: "the panel",
        how: `left under its first name — ${dirName} was already taken`,
        at: new Date().toISOString(),
        collision: true,
        moved: false,
      });
      return {
        ok: true,
        unchanged: true,
        collision: true,
        path: oldPath.replace(/\\/g, "/"),
        branch: row.branch || null,
        jobs: 0,
        named,
        warning: `${dirName} already exists — the tree keeps its first name`,
      };
    }
    return { error: `${dirName} already exists`, status: 409 };
  }
  // A running agent holds the tree as its cwd, and git refuses to move a worktree something is standing in.
  const busy = jobs
    .list()
    .find(
      (j) =>
        isLiveJobStatus(j.status) &&
        jobTreePath(j) &&
        path.resolve(jobTreePath(j)) === oldPath,
    );
  if (busy) return { error: `an agent is running in that worktree (${busy.id}) — stop it first`, status: 409 };
  // Claim it BEFORE the git work, and only for the automatic half: two events of one turn settle within a second of
  // each other, and both of them would otherwise find a tree whose one name has not landed yet. The claim keeps the
  // cut marker (so the tree is still this run's to name if the git work dies with the process) and is settled below
  // once something lands, so a tree is never frozen under a name it did not get.
  if (once) {
    treeNames.record(key, {
      name: dirName,
      dir: dirName,
      branch: row.branch || null,
      tag,
      by: by || "the panel",
      how: how || "the automatic rename",
      at: new Date().toISOString(),
      cut: true,
      cutRun: run || null,
      claimedOnly: true,
      // A claim is a real attempt at a name: clear any earlier `skipped` mark, or a tree that was spared once
      // would keep claiming it had been named and hide its own name from the board.
      skipped: false,
    });
  }
  // The branch the tree is actually on, read BEFORE the directory is moved: after `worktree move` the old path is
  // gone, so the same question asked there can only fall back to the store — and a row that discovery has not
  // scanned yet has no branch at all, which left the directory renamed and the branch behind. Git is the authority
  // and it is asked while it can still answer.
  const oldBranch = await execP("git", ["-C", oldPath, "symbolic-ref", "--short", "HEAD"], { timeout: 20_000, windowsHide: true })
    .then((r) => String(r.stdout || "").trim())
    .catch(() => row.branch || null);
  // Windows will not rename a directory that any process has open, and an agent's shell lives in its tree long after
  // its turn ends — so the directory move is best-effort and the branch rename is the part that lands. Both halves
  // are retried: a file indexer, a scan worker or a ref lock holds one of them for a moment, and one retry each is
  // what keeps a transient lock from leaving a tree's name and its branch disagreeing.
  let moved = false;
  let whyNot = "";
  for (let attempt = 0; attempt < 3 && !moved; attempt += 1) {
    try {
      await execP("git", ["-C", project.path, "worktree", "move", oldPath, newPath], { timeout: 90_000, windowsHide: true });
      moved = true;
    } catch (e) {
      whyNot =
        String((e && e.message) || e)
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
          .pop() || "the directory is held open";
      if (attempt < 2) await new Promise((r) => setTimeout(r, 250));
    }
  }
  const newBranch = `wtgui/${dirName}`;
  let branchRenamed = false;
  if (oldBranch && oldBranch !== newBranch) {
    // A scan running in a worker thread can hold a ref lock for a moment ("cannot lock ref"), and the whole point of
    // this is a name: try again, longer than a scan's tick, before giving up on the branch half.
    for (let attempt = 0; attempt < 6 && !branchRenamed; attempt += 1) {
      try {
        await execP("git", ["-C", project.path, "branch", "-m", oldBranch, newBranch], { timeout: 30_000, windowsHide: true });
        branchRenamed = true;
      } catch {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  const finalPath = moved ? newPath : oldPath;
  // A locked BRANCH follows its own rename. `git branch -m` keeps the branch's identity — its history and its ref —
  // so a branch the reader locked is the SAME branch under a new name. Leaving the lock on the old name would
  // silently unprotect a turnover branch the moment the panel auto-named a tree on it, which is exactly the case
  // the branch scope exists for. Tied to `branchRenamed`, not to `moved`: the branch half lands on its own when a
  // process holds the directory open, and the protection has to follow whichever half moved.
  const heldBranch = oldBranch ? locks.branchEntry(projectName, oldBranch) : null;
  if (branchRenamed && heldBranch) {
    locks.setBranch(projectName, oldBranch, false);
    locks.setBranch(projectName, newBranch, true, { by: heldBranch.by || "the reader", path: finalPath });
    log(`branch lock follows the rename: ${oldBranch} -> ${newBranch}`);
  }
  if (moved) {
    // A locked tree stays locked when it moves. The lock is keyed by the directory (lib/locks.js), so a rename would
    // otherwise unlock a tree nobody asked to unlock — the old key goes and the new path carries the same record.
    const held = locks.treeEntry(projectName, row.path);
    if (held) {
      locks.setTree(projectName, row.path, false);
      locks.setTree(projectName, finalPath, true, { by: held.by || "the reader", branch: branchRenamed ? newBranch : held.branch || oldBranch });
      log(`lock follows the rename: ${row.path} -> ${finalPath.replace(/\\/g, "/")}`);
    }
    // The owner needs no line here, and that is the point of its key: `ownerKey` reads the tree's six-hex tag, which
    // a rename keeps, so the owner the reader set is the same entry before and after this function runs. A path-keyed
    // owner would have to be moved here and would still be orphaned by the panel's other rename paths.
    scheduler.store.dropRow(projectName, row.path);
    broadcast({ type: "drop", project: projectName, path: row.path });
  }
  // Nothing of the rename landed (the directory is held open AND the branch would not move): hand the tree back as the
  // cut tree it still is, rather than leaving a claim on a name it never got. Handing it back to the CUT state (not
  // forgetting it) keeps "this run cut it, nobody has named it" intact: a later event of the same run may try again,
  // and a seed — which would fix the name for good — can never slip in behind it.
  if (!moved && !branchRenamed) {
    if (once) {
      treeNames.record(key, {
        name: base,
        dir: base,
        branch: oldBranch || row.branch || null,
        tag,
        by: "the panel",
        how: "cut for this run — its one name did not land, so it is still this run's to give",
        at: new Date().toISOString(),
        cut: true,
        cutRun: run || null,
        claimedOnly: false,
      });
    }
    // Said out loud: a rename that did not land is the one case a reader (or a harness) cannot see from the board, and
    // the reason is otherwise only in the code.
    log(`naming ${oldPath}: the directory would not move (${whyNot}) and the branch would not move either — nothing was renamed`);
    const scanned = await scheduler.scanOne(project, finalPath.replace(/\\/g, "/"), "full").catch(() => null);
    return {
      ok: true,
      moved: false,
      path: finalPath.replace(/\\/g, "/"),
      branch: (scanned && scanned.branch) || oldBranch,
      branchRenamed: false,
      jobs: 0,
      warning: `the directory keeps its old name (${whyNot})`,
    };
  }
  // Read the renamed tree in now, not on its next scan: the store's branch name is what the next rename reads, and the
  // board should show the new name in the same breath as the banner.
  const scanned = await scheduler.scanOne(project, finalPath.replace(/\\/g, "/"), "full").catch(() => null);
  const finalBranch = (scanned && scanned.branch) || (branchRenamed ? newBranch : oldBranch);
  // Every record the panel keeps about the tree follows the move — the paths AND the branch name, in the job, the
  // measured tree and the completion payload alike (lib/jobs.js `repointPath`). Done HERE rather than at the top of
  // the function because the branch the tree actually ended up on is only known once it has been read back: passing
  // the old name would have left `branch` spelling a ref git no longer has, which is half of what the panel's own
  // dogfood run found on a renamed tree's earlier turn.
  const repointed = jobs.repointPath(oldPath, finalPath, { branch: finalBranch, oldBranch });
  // The record follows the tree: a name with no tag gets one here (rename keeps a tag, and makes one when the tree
  // had none), so the key changes with the name and the old one is dropped. settle() — not record() — is the write
  // that says the name is final: it clears the cut marker so no later event, and no later run, can give this tree
  // another one.
  const keyAfter = treeKey({ project: projectName, path: finalPath });
  if (keyAfter !== key) treeNames.forget(key);
  const named = treeNames.settle(keyAfter, {
    name: path.basename(finalPath),
    dir: path.basename(finalPath),
    branch: finalBranch || null,
    tag: tagOf(finalPath) || tag,
    by: by || "the panel",
    how: how || `renamed after “${wanted}”`,
    at: new Date().toISOString(),
    moved,
    from: base,
    claimedOnly: false,
    // A rename that actually landed is the tree's name: clear any `skipped` mark left by an earlier refusal.
    skipped: false,
  });
  return {
    ok: true,
    moved,
    path: finalPath.replace(/\\/g, "/"),
    branch: finalBranch,
    branchRenamed,
    jobs: repointed,
    named,
    warning: moved ? null : `the directory keeps its old name (${whyNot})`,
  };
}

// A tree is named from the prompt, and Hermes names the session from the work itself a moment later ("Fix delete
// worktree button not removing directory"). The reader wants the tree to take that name the moment the session is
// first named — not at the end of a later turn — so the policy is asked on every job event that carries a title.
// ONCE PER TREE, and that "once" is the ledger rather than a hope (lib/tree-names.js): the panel records the tree at
// the cut with the id of the run that cut it, only that record is eligible, and a rename settles it. A tree that was
// already here is seeded under the name it was found with and never enters this path at all.
naming = new WorktreeNaming({
  ledger: treeNames,
  // The project a tree belongs to, by path — the same lookup the board uses to place a row.
  projectForPath: (p) => spawnFeature.projectForPath(p),
  // THE ROW'S TITLE ONLY. A run's title is the queue row's own (lib/tree-slug.js `rowTitle`), carried on the record
  // by the cut; Hermes' session title is generated from the brief body and may invert it (job 91b460ea: "Do not
  // remove multiple choice options..." became "Remove multiple choice options..."), so it is never read here. A run
  // with no row title offers nothing, and the tree keeps the name its cut gave it.
  titleFor: (job) => job.title || "",
  // A tree a live run is standing in cannot be moved by git, so the attempt waits for the settle rather than fail.
  // The run's own directory is the answer (lib/job-trees.js): a card whose owner was recorded elsewhere is still a
  // live run in the tree its cwd names.
  isBusy: (dir) =>
    jobs.list().some((x) => isLiveJobStatus(x.status) && jobTreePath(x) && normPathKey(jobTreePath(x)) === normPathKey(dir)),
  rename: (args) => renameWorktree(args),
  log,
  // The boot backfill: a tree that was here before this process must be written down before any restored run's
  // title is considered, or "no entry" would let it through.
  ready: treeNamesReady,
});

// An earlier turn's record outlives its tree's name: the panel renames a tree once, and a job written before that
// rename keeps the path and branch it was written with unless something moves them. The rename itself repoints every
// record it can see (lib/jobs.js `repointPath`, called from renameWorktree); this pass is for the records it could
// not see — a card restored over a tree an earlier process renamed, or a tree moved by another tool. Each dead
// reference is resolved through the naming ledger by the six-hex tag a rename keeps, and a record nothing can place
// is marked so the card says the tree was renamed instead of quoting a directory that is gone. Run once, after the
// boot seeding has written the fleet down: before that the ledger has no entry for a tree it is about to seed.
function resolveThroughNamingLedger({ path: gone, branch, projectPath }) {
  const project = spawnFeature.projectForPath(gone) || spawnFeature.projectForPath(projectPath) || null;
  if (!project?.name || !project.path) return null;
  const rec = treeNames.forTree({ project: project.name, path: gone, branch });
  // A cut record is a tree waiting for its one name, not a name it has: nothing to resolve to.
  if (!rec || namingState(rec) !== "named") return null;
  const dir = String(rec.dir || "").trim();
  const name = String(rec.name || "").trim();
  const at = (p) => (p && existsSync(p) ? p.replace(/\\/g, "/").replace(/\/+$/, "") : null);
  const found =
    at(path.isAbsolute(dir) ? dir : "") ||
    at(name ? path.join(project.path, ".worktrees", name) : "") ||
    at(dir ? path.join(project.path, ".worktrees", dir) : "") ||
    at(dir ? path.join(project.path, dir) : "");
  return found ? { path: found, branch: rec.branch || branch || null } : null;
}

void treeNamesReady
  .then(() => {
    const out = jobs.reconcileTreeRecords({ resolve: resolveThroughNamingLedger });
    if (out.moved || out.unresolved) {
      log(
        `tree-names: ${out.moved} job record(s) repointed to their tree's current name, ` +
          `${out.unresolved} left saying the tree was renamed (their path is gone and the ledger cannot place it)`,
      );
    }
  })
  .catch(() => {});

// The cut half of the ledger, called by lib/jobs.js around `git worktree add`: BEFORE the directory exists the tree is
// recorded as this run's to name, and if git then fails the record is handed back. Injected here because the ledger
// and the project registry are this file's, and lib/jobs.js must stay usable without either.
jobs.naming = {
  cut: ({ repoDir, path: tree, branch, tag, run, thread, phrase = null, phrased = false }) => {
    const project = registry.projects.find((p) => normPathKey(p.path) === normPathKey(repoDir));
    if (!project?.name) return null; // not a project the panel watches: discovery will seed it instead
    const key = treeKey({ project: project.name, path: tree, branch });
    const rec = treeNames.claimCut(key, {
      name: path.basename(tree),
      dir: path.basename(tree),
      branch: branch || null,
      tag: tag || tagOf(tree) || null,
      // The phrase the tree was NAMED with (row 796), when its cut had one: a phrased tree's name is settled at the
      // cut, and the automatic session-title rename reads this record to refuse it.
      phrase: phrase || null,
      phrased: phrased === true,
      by: `run ${run || "?"} (${thread || "?"})`,
      how: "cut by this panel — its one name is the run's to give",
      at: new Date().toISOString(),
      cutRun: run || null,
      cutThread: thread || null,
    });
    if (rec?.cut) log(`tree-names: ${project.name}::${path.basename(tree)} is cut for run ${run || "?"} — one name allowed`);
    return rec;
  },
  release: ({ repoDir, path: tree, tag, run }) => {
    const project = registry.projects.find((p) => normPathKey(p.path) === normPathKey(repoDir));
    if (!project?.name) return false;
    const key = treeKey({ project: project.name, path: tree });
    // Only the record THIS cut wrote is withdrawn: a tree that already had one (seeded, named, cut by another run)
    // is not this run's to erase, and a failed `git worktree add` must not leave a claim on a directory nobody made.
    const rec = treeNames.get(key);
    if (!rec?.cut || (rec.cutRun && run && String(rec.cutRun) !== String(run))) return false;
    return treeNames.forget(key);
  },
};

// Rows are written by the scheduler, so their copy of the panel-agent state is as old as that
// row's last scan (45-90s on a big fleet). Overlay it at snapshot time: a turn starting or
// finishing is known here immediately, and the row must not keep claiming "done" meanwhile.
function withLiveAgents(snap) {
  const agents = jobs.agentPaths();
  if (!agents.size) return snap;
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const mine = agents.get(normPathKey(row.path));
      if (!mine) continue;
      row.panelAgent = mine;
      row.signals = { ...(row.signals || {}), panel: { on: mine.running > 0, running: mine.running, total: mine.total, threads: mine.threads } };
      // The stored row may already name this reason from its last scan; replace it, never stack it.
      const base = String(row.liveWhy || "").replace(/panel-agent\(\d+\)/g, "").trim();
      if (mine.running > 0) {
        row.live = true;
        row.lastAliveAt = new Date().toISOString();
        row.liveWhy = `${base ? `${base} ` : ""}panel-agent(${mine.running})`;
      } else {
        // A turn just finished. The row the scan wrote may still say live because the agent WAS
        // running then; drop that reason now and let the other signals decide.
        const s = row.signals || {};
        const other = Boolean(s.hermes?.on || s.claude?.on || s.board?.on || s.ports?.on || s.files?.on);
        if (!other) {
          row.live = false;
          row.liveWhy = base || "no session, board entry, port or file edit";
        } else {
          row.liveWhy = base;
        }
      }
    }
  }
  return snap;
}

// The initiatives a row belongs to (lib/initiatives.js). The store is keyed by tree path and never lives on the row, so
// this overlay is what puts it there: a scan rebuilds a row and the membership is still read from the one document
// beside the locks. Absence is the normal case - a worktree with no initiative is drawn as a dash in the chart and
// nothing anywhere enforces one, because an initiative is a way to hold a big piece of work together and not a field
// every tree must have. One index per snapshot, not one lookup per row.
function withInitiatives(snap) {
  const index = initiatives.index();
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const mine = index.get(normTreePath(row.path));
      if (mine && mine.length) row.initiatives = mine;
      else delete row.initiatives;
    }
  }
  return snap;
}

// WHAT KIND OF TREE THE CUT MADE, stamped on the row so the page can draw it without reading the book.
//
// The record is written once, at the cut (lib/branch-kind.js; lib/jobs.js `rememberParent`), keyed by the tree's tag
// in branch-parents.json. Until this overlay the only readers were the push rule and a hand-written lookup: a row said
// nothing about its kind, and finishing a landing on a research tree meant opening the JSON file or calling
// /api/worktree/kind-lift by hand. The fields travel the way the lock, the owner and the round's name do:
//
//   branchKind        "turnover" | "research", absent when no record was written for this tree
//   branchKindLabel   the reader's words from lib/branch-kind.js KIND_LABELS (one vocabulary, not a second copy)
//   branchKindLifted  true once the reader lifted a local-only kind; the kind itself never changes
//   branchKindPreLiftedBy  the queue row ("row 186") a SPAWN carried when the cut itself was recorded lifted; absent
//                     when a person lifted it at /api/worktree/kind-lift - the same flag, with its reason said
//   branchKindParent  the parent branch the record names, for the mark's tooltip
//
// The lookup is `jobs.treeKindFor`, the same matcher the push rule and the lift route use, so a branch renamed after
// its cut still finds its record by tag and the row cannot disagree with the gate. A row with no record carries none
// of these fields: absence is "nothing was written here", not a third kind.
function applyTreeKind(row, project = null) {
  if (!row) return row;
  const branch = String(row.branch || "").trim();
  // A row standing on one of the project's turnover BRANCHES is the container by definition, whether or not a record
  // was written for it: the branch is the project's own statement that this is where a feature's work collects. A cut
  // made by the panel writes the same kind into the book; this is the branch that one was found by hand, or whose
  // record was never written (a tree put on the branch before the kind rule existed).
  const container =
    project && branch
      ? turnoverBranchesOf(project).find((entry) => String(entry.branch || "").trim().toLowerCase() === branch.toLowerCase()) || null
      : null;
  const rec = typeof jobs.treeKindFor === "function" ? jobs.treeKindFor({ tree: row.path, branch: row.branch }) : null;
  const kind = rec && BRANCH_KINDS.includes(String(rec.kind || "").trim()) ? String(rec.kind).trim() : container ? "turnover" : "";
  if (!kind) {
    delete row.branchKind;
    delete row.branchKindLabel;
    delete row.branchKindLifted;
    delete row.branchKindPreLiftedBy;
    delete row.branchKindParent;
    delete row.branchKindStated;
    delete row.branchKindInferred;
    delete row.turnoverContainer;
    return row;
  }
  row.branchKind = kind;
  row.branchKindLabel = KIND_LABELS[kind] || kind;
  row.branchKindLifted = rec?.lifted === true;
  row.branchKindPreLiftedBy = rec?.lifted === true && rec.preLiftedBy ? String(rec.preLiftedBy) : null;
  row.branchKindParent = rec?.parent || null;
  // WHICH HALF OF THE KIND the record holds: the word a row or the reader stated, or the cut's own derivation. The Kind
  // column draws `kind` either way - a tree the panel can classify is a tree whose push is gated - and these two say
  // which one it was, so a page can mark a derived kind as derived instead of reading it as somebody's answer.
  row.branchKindStated = rec?.statedKind ? String(rec.statedKind) : null;
  row.branchKindInferred = rec?.inferredKind ? String(rec.inferredKind) : null;
  // The container's own branch name, stamped so the page does not have to cross-check the project record for every
  // row it draws; absent on every row that is not one of the project's turnover branches.
  if (container) row.turnoverContainer = String(container.branch || branch);
  else delete row.turnoverContainer;
  return row;
}

// The same fact over every row a snapshot carries. Cost is one scan of the branch-parents book per row, capped at
// 500 records (lib/jobs.js `saveParents`); measured at ~4 ms for a 140-row board, against a snapshot build that is
// already 300 ms.
// THE TURNOVER THE WIRE CARRIES IS THE CHECKED ONE (queue row 1217). A project's `turnoverBranches` on config.json is
// a list of NAMES; `turnoverRef` is what the last ref read found behind them. This replaces the snapshot's list with
// the OFFERED branches only - a branch the check found absent is not a base a SPAWN can use, so the chip, the chart's
// container rows and the SPAWN FROM line must not name it - and adds `turnoverAbsent` (name, sha, recorded time,
// reason) and `turnoverRenamed` beside it. Applied LAST so the decorators before it still read the raw registry list
// (a row standing on a branch named by the config is still recognised as a turnover row).
function withTurnoverRefs(snap) {
  for (const project of snap.projects || []) {
    Object.assign(project, turnoverView(project));
    // THE AGE OF THE ANSWER (queue row 1465). The chip carries the checked age, and it must mark a stamp that is older
    // than twice the clock the check actually runs on. That clock is the PROJECT PASS (`slowSeconds`), not the
    // 30-second guard inside it: the guard only skips a second call in one pass, so a mark at twice 30 s would be lit on
    // every project between two passes and would say nothing. A stamp inherited across a restart is exactly the case
    // this exists for - the row's own 51 dead containers were drawn off a stamp 19 minutes old.
    const checkedAt = String(project?.turnoverRef?.checkedAt || "").trim();
    if (checkedAt) project.turnoverCheckedAt = checkedAt;
    else delete project.turnoverCheckedAt;
    project.turnoverStaleAfterMs = 2 * Math.max(60_000, Number(config?.slowSeconds ?? 1200) * 1000);
    // THE RELEASED ROW'S LINK (queue row 1390): the bar draws the pull request number as a page, because "released" is a
    // claim a reader checks. Built from the project's host record - the same template machinery the PR cell uses - so a
    // GitHub `.../pull/<n>` and a Bitbucket Server `.../pull-requests/<n>` both come out right, and an unmapped host
    // leaves a number with no page rather than a guessed URL.
    for (const row of Array.isArray(project.turnoverReleased) ? project.turnoverReleased : []) {
      if (!row || !row.releasedPr) continue;
      const link = hosts.linkFor(project, "pull", { pr: row.releasedPr, branch: row.branch, main: project.mainBranch });
      if (link?.url) row.prUrl = link.url;
    }
  }
  return snap;
}

function withTreeKinds(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) applyTreeKind(row, project);
  }
  return snap;
}

// WHERE A TREE WAS CUT FROM, in the row's own words (lib/parent-line.js). The row already carries the resolved parent
// (`row.parent` / `row.parentSource`, from the parent book by way of the scan); what it could not say is HOW SURE that
// answer is. This stamps the sentence onto the row, from two sources and never a third:
//
//   recorded    the cut book (`branch-parents.json`) through lib/worktrees.js `recordedParentFor`, keyed tag:<six hex>
//               then tree:<path>. `jobs.loadParents()` is the ONE read of that file per snapshot - the same cost
//               `withTreeKinds` already pays per row, spent once instead of once per row.
//   reconstructed  the parent book (lib/parents.js), which is the only reconstruction path, with its reason. A
//               backfilled answer is LABELLED reconstructed; it is never drawn as a record.
//
// A row that is the project's own checkout has no parent to name (it IS the base), and a row that is the project's
// turnover branch has nothing above it - lib/parent-line.js says so for the second, and this leaves the first alone.
// The SAME helper stamps a row frame (`rowExtras`), because a row frame replaces the page's row wholesale.
function parentLineForRow(project, row, book) {
  const checkout = normTreePath(project.path || "");
  if (checkout && normTreePath(row.path || "") === checkout) return null;
  const branch = String(row.branch || "").trim();
  const rec = parents && typeof parents.get === "function" && branch ? parents.get(project.name, branch) : null;
  const turnovers = new Set(turnoverBranchesOf(project).map((entry) => String(entry.branch || "").trim().toLowerCase()).filter(Boolean));
  return parentLineFor({
    book,
    tree: row.path,
    branch,
    parent: (rec && rec.parent) || row.parent || null,
    parentSource: (rec && rec.parentSource) || row.parentSource || "unknown",
    why: (rec && rec.why) || "",
    refused: (rec && rec.refused) || "",
    mainBranch: project.mainBranch || null,
    turnover: Boolean(branch) && turnovers.has(branch.toLowerCase()),
  });
}

function withParentLines(snap) {
  const book = typeof jobs.loadParents === "function" ? jobs.loadParents() : null;
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const line = parentLineForRow(project, row, book);
      if (line) row.parentLine = line;
      else delete row.parentLine;
    }
  }
  return snap;
}

// The reader's lock travels with the snapshot the way the naming ledger does: git knows nothing about it, the
// scanner must not have to, and the row is where it has to be visible. A row with no `lock` is unlocked — absence is
// the default, so an unlocked row costs nothing on the wire and a store that cannot be read cannot make a tree look
// protected. `tree` and `branch` are independent bits: the row draws one toggle for each, and `by` says which one
// refused a delete.
function withLocks(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const lock = locks.check({ project: project.name, path: row.path, branch: row.branch });
      if (!lock.locked) {
        delete row.lock;
        continue;
      }
      row.lock = {
        tree: lock.tree,
        // `branch` is the branch's NAME and `branchLocked` is the boolean; a row that merely HAS a branch must not
        // read as a locked one. The row draws one toggle per bit and names the branch in its tooltip.
        branch: lock.branch,
        branchLocked: lock.branchLocked,
        locked: true,
        by: lock.by,
        at: lock.at,
        reason: lock.reason,
        line: describeLock(lock.by === "branch" ? { at: lock.at, by: lock.branchBy } : { at: lock.at, by: lock.treeBy }, lock.by === "branch" ? "branch" : "worktree"),
      };
    }
  }
  return snap;
}

// Who owns a tree: the assistant whose ROLE LABEL the row's bullet list draws and whose optional chart column says
// "Manager 1". Stored beside the lock (lib/locks.js `owners`) for the same reason — it is the panel's own answer about
// a directory git knows nothing about — and overlaid here for the same reason the lock is: the scanner reads git, this
// reads the panel's store.
//
// Three rules, all of them readable from these two functions:
//
//   * the STORE holds an id and nothing else, and the ID is `<project>::<the tree's six-hex tag>` — not the path and
//     not the branch, both of which the panel itself rewrites when it renames a tree (lib/locks.js `ownerKey`);
//   * the NAME, the numbered LABEL and the ROLE are all resolved here, on every read, from the records the board
//     holds: the cell's text is the assistant's own name ("Assistant #1"), its tooltip carries the numbered role
//     label ("Manager 1") and the detail's bullet reads "<name> — <role>" ("Assistant #1 — Manager"). Renaming a
//     role therefore renames every surface without touching one byte of the store, and a role label can never be
//     mistaken for the assistant's name;
//   * ABSENCE is Assistant #1, so a tree nobody moved carries no record and a store written before owners existed
//     needs no migration. An owner that is no longer on the board falls back to #1 TOO, and says so: the row keeps
//     `stored` (the id the reader gave it) and a `fallback` sentence, because a silent fallback is the reader's
//     setting appearing to have been ignored.
//
// THE ROUTING ANSWER, not just the cell's: `locks` is injected into the Assistant, and `assistantIdForJob` reads this
// same store to decide whose wake a settled run is and whose settings judge it (`lib/assistant.js`). One store, one
// answer — a row that says "Assistant #2" and a wake that lands on #1 is the defect this wiring closes.
function ownerFields(rec) {
  // A record missing entirely still answers with the default owner's name rather than an empty string: a row is
  // never drawn from nothing, and the cell must not be the one place a dash appears. The label and the role stay
  // empty there — inventing "Manager 1" for a board that has no records would state a role nothing answered for.
  if (!rec) return { id: DEFAULT_OWNER, name: "Assistant #1", label: "", role: "" };
  return { id: rec.id, name: rec.name, label: assistant.roleLabelOf(rec) || "", role: assistant.roleNameOf(rec) || "" };
}

function assistantForRow(projectName, row) {
  const stored = locks.owner({ project: projectName, path: row.path, branch: row.branch });
  const wanted = stored || DEFAULT_OWNER;
  const rec = assistant.assistants.find((a) => a.id === wanted) || null;
  if (rec) return ownerFields(rec);
  // The default owner itself must always answer; a store that has lost #1 (a hand-edited file) still draws a name
  // rather than an empty cell.
  const first = assistant.assistants.find((a) => a.id === DEFAULT_OWNER) || null;
  if (!stored) return ownerFields(first);
  // The stored owner is gone: the row keeps the id the reader gave it AND the sentence that says who owns the tree
  // now, so the fallback is explained on the surfaces rather than silently reading like the reader's own choice.
  return {
    ...ownerFields(first),
    stored,
    fallback: `${stored} is not on the board any more, so ${first?.name || "Assistant #1"} controls this worktree until you set an owner again`,
  };
}

function withAssistantOwners(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) row.assistant = assistantForRow(project.name, row);
  }
  return snap;
}

// The same overlay for the other ways a row reaches a browser: the store's per-row event (the scanner's own row,
// which knows nothing about owners or rounds) and the reconcile route's answer. `assistant` is constructed after the
// store listener that calls this, and a row event can only come from a scan, so the null check is a guard, not a path.
//
// The ROUND's name for a tree rides here for the same reason the owner does: `pipelineRun.round` and
// `pipelineRun.trees` are written at the cut, and lib/round-tree-names.js reads one display name per tree out of
// them. A `row` frame replaces the page's row wholesale, so a name stamped only into the snapshot would be erased by
// the next scan of that tree; the page paints `row.round.display` (public/app.js `treeTitleOf`).
function rowExtras(projectName, row) {
  return syncTiming.measure("row extras", () => {
    if (!row) return row;
    const out = { ...row };
    const project = (registry.projects || []).find((p) => p.name === projectName) || null;
    // The kind rides the row frame for the same reason the owner and the round's name do: a `row` event REPLACES the
    // page's row, so a kind stamped only into the snapshot would blink off the mark on the next scan of that tree.
    applyTreeKind(out, project);
    // WHERE IT WAS CUT FROM rides here too, and for a sharper reason: the chart's attachment reads this line, so a
    // frame without it would detach a recorded child from its container until the next full snapshot. `jobs.treeParents`
    // is the in-memory copy of the cut book the panel keeps current, so this is a map lookup, not a file read.
    if (project) {
      const line = parentLineForRow(project, out, jobs.treeParents instanceof Map ? jobs.treeParents : null);
      if (line) out.parentLine = line;
      else delete out.parentLine;
    }
    if (!assistant) return out;
    out.assistant = assistantForRow(projectName, out);
    const rec = typeof assistant.roundNames === "function" ? assistant.roundNames().get(roundTreeKey(out.path)) : null;
    if (rec) out.round = rec;
    else delete out.round;
    // A per-row frame replaces the row wholesale on the page, so the initiative overlay has to travel with it - a row
    // event without this would blink a chart chip off until the next full snapshot.
    const mine = initiatives.forTree(out.path);
    if (mine.length) out.initiatives = mine;
    else delete out.initiatives;
    // The same for a collision: a per-row frame must carry the marker's list, or a row that has just collided draws
    // without its marker until the next full snapshot.
    const crossing = collisions.forTree(out.path);
    if (crossing.length) out.collisions = crossing;
    else delete out.collisions;
    const past = collisions.historyFor(out.path);
    if (past.length) out.collisionHistory = past;
    else delete out.collisionHistory;
    return out;
  });
}

// The same round names, overlaid on the rows a snapshot carries.
function withRoundNames(snap) {
  const names = assistant && typeof assistant.roundNames === "function" ? assistant.roundNames() : new Map();
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const rec = names.get(roundTreeKey(row.path));
      if (rec) row.round = rec;
      else delete row.round;
    }
  }
  return snap;
}

// What the panel itself knows about a tree's name — who gave it and when — is in no git repository, so it travels
// with the snapshot the way the live agent state does. A row that carries `named` is a row the automatic rename
// will never touch again; one without it is a tree still waiting for the run that will name it.
function withTreeNames(snap) {
  for (const project of snap.projects || []) {
    for (const row of project.worktrees || []) {
      const rec = treeNames.forTree({ project: project.name, path: row.path, branch: row.branch });
      // A cut record is a tree waiting for its one name, not a tree that has one: the row must not claim a name
      // nobody has given it yet (the tooltip is the only place this shows, and it would say "named by run …").
      // A `skipped` record says the panel looked and LEFT THE NAME ALONE (the branch already carried its own
      // commits): it is written so the title sweep stops asking, not because a name landed, so the row must not
      // claim to have been named either. The ledger keeps the reason for anyone reading the file.
      // A cut tree's record can still carry the title the automatic half DECLINED (it promised a PR, a commit, a
      // merge). That is not a name, but it is why the tree keeps the name it was cut with, so the row carries it
      // separately — the ✎ tooltip says it was offered and turned down, and no `named` line is invented for it.
      if (rec && namingState(rec) === "cut" && rec.offered?.title) {
        row.nameOffer = {
          title: rec.offered.title,
          why: rec.offered.why || "",
          at: rec.offered.at || null,
          line: describeNaming(rec),
        };
      } else {
        delete row.nameOffer;
      }
      if (!rec || namingState(rec) === "cut" || rec.skipped) {
        delete row.named;
        continue;
      }
      row.named = {
        name: rec.name || null,
        by: rec.by || null,
        at: rec.at || null,
        how: rec.how || null,
        claimedOnly: Boolean(rec.claimedOnly),
        line: describeNaming(rec),
      };
    }
  }
  return snap;
}

// ---- the two directories the panel keeps its things in ---------------------------------------------
// The page shows these, with their sizes, and offers to open either or to empty the scratch one. Both numbers come
// from lib/paths.js's cached walk (60 s), so a board polled every few seconds never pays for a fresh stat of the
// attachments folder; `at` says how old the reading is rather than the page pretending it is live.
function pathsInfo() {
  const data = sizeOf(config.dataDir);
  const scratch = sizeOf(config.scratchDir);
  const cache = sizeOf(config.cacheDir);
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  return {
    dataDir: config.dataDir,
    dataSource: config.dataDirSource,
    // `split` (state/, attachments/, logs/ inside) or `flat` (a PANEL_CONFIG instance's own folder).
    dataLayout: config.dataLayout,
    dataBytes: data.bytes,
    dataFiles: data.files,
    // null until the first background walk lands, so the row says "measuring…" instead of a false "0 B".
    dataMeasuredAt: iso(data.at),
    scratchDir: config.scratchDir,
    scratchSource: config.scratchDirSource,
    scratchBytes: scratch.bytes,
    scratchFiles: scratch.files,
    scratchDirs: scratch.dirs,
    scratchMeasuredAt: iso(scratch.at),
    // Whether Clean scratch will work at all: it refuses a folder the panel did not make (paths.js, SCRATCH_MARKER).
    scratchMarked: existsSync(path.join(config.scratchDir, SCRATCH_MARKER)),
    // THE CACHE ROOT (queue row 1453): the settings and board snapshots a warm start reads, resolved like the state
    // directory and pruned by size in lib/maintenance.js. Its size rides here so the Data tab can show the third
    // folder beside the two it already paints, from the same 60 s cached walk.
    cacheDir: config.cacheDir,
    cacheSource: config.cacheDirSource,
    cacheBytes: cache.bytes,
    cacheFiles: cache.files,
    cacheMeasuredAt: iso(cache.at),
    // Where the pieces sit, so the row can say "the job store is under state/" without the reader guessing.
    stateDir: config.stateDir,
    attachmentsDir: config.attachmentsDir,
    logsDir: config.logsDir,
    // Where this board's history came from, from the data directory's own journal — so it is still answerable on
    // every later boot. `thisBoot` is true only on the boot that did the copy.
    migrated: lastMigration
      ? { files: (lastMigration.copied || []).length, from: lastMigration.from, to: lastMigration.to, at: lastMigration.at, thisBoot: stateMigration.migrated }
      : null,
    at: iso(data.at || Date.now()),
  };
}

// ---- the steward's own reads ------------------------------------------------------------------------------------
// One project, re-read from git and classified: the parent book is refreshed first, because a plan that guessed a
// different parent from the board would be two answers to one question, and the row is the one the reader is looking
// at. Cost is a handful of git calls per local branch, which is why nothing here runs on a scan tick.
async function stewardProject(name) {
  const project = (registry.projects || []).find((p) => p.name === name) || null;
  if (!project) return { status: 404, error: `unknown project: ${name || "(none)"}` };
  const rows = store.rowsFor(project.name) || [];
  const branches = rows.map((r) => r.branch).filter(Boolean);
  await parents.refresh({ project: project.name, repoDir: project.path, mainBranch: project.mainBranch, branches });
  const map = new Map();
  for (const rec of parents.state(project.name)) map.set(rec.branch, rec);
  const entries = await inspectProject({ project: project.name, repoDir: project.path, rows, parents: map, mainBranch: project.mainBranch });
  const plan = buildPlan({ project: project.name, repoDir: project.path, entries, questions: questions.list(project.name), mainBranch: project.mainBranch });
  return { project, rows, map, entries, plan };
}

function snapshot() {
  return snapshotCache.get();
}

// THE JOBS PANE'S CHEAP HALF (queue row 1300). A job record's expensive fields are all console detail that the board's
// own poll does not draw: `toolTimings` (the completed calls, capped at 200 - 654,776 bytes over 96 records measured on
// the live panel), `completion` (the settle payload - 233,295 bytes, read by the console's message board, which builds
// its entries from the store itself) and `lines` (the console tail - 459,322 bytes at the store's 60-line cap).
//
// What the board needs of them: `toolCallCount`, which is already on the record and is what the turn head draws, and
// the last few console lines a settled card falls back to when this tab never watched the turn. So the snapshot sends
// the count, 40 lines and how many it dropped, and no completion at all. `/api/jobs` and the job-detail reads still
// answer the whole record: they are read on demand by the pane that shows the timings, not on every board poll.
const BOARD_JOB_LINES = 40;

// THE FIELDS THIS PANE NEVER SHIPS (queue row 1632), audited against the page rather than guessed: a property read of
// each name across every script under public/ answers zero. Each is a record of something that happened, persisted for
// the store, a repair or a route that reads the job itself - never for a board that has 732 rows to paint:
//   answerSalvage   what the run's answer salvage decided  (16,046 B over 100 live cards)
//   projectPath     the project a run was posted for        ( 4,985 B)
//   clarifyUnavailable  a turn that hit a gateway without clarify
//   reapHeld        the reaper's stand-down                 (read from `stuck.held`, which still ships)
//   streamReset     a turn whose stream was reset at line 0
//   resolvedWithoutStream  how a card settled with no stream
// The pane is polled every few seconds by every open tab; a field no script reads is a field the poll pays for with
// nothing drawn for it. A field a SURFACE does read stays: `lastLine` (the queue's requeue reason), `lastEvent` (the
// standing rule a manager is told to follow) and `prompt` are not on this list for that reason.
const BOARD_JOB_DROPS = Object.freeze([
  "answerSalvage",
  "projectPath",
  "clarifyUnavailable",
  "reapHeld",
  "streamReset",
  "resolvedWithoutStream",
]);

function boardJob(job) {
  if (!job || typeof job !== "object") return job;
  const { toolTimings, completion, lines, ...rest } = job;
  for (const key of BOARD_JOB_DROPS) delete rest[key];
  const all = Array.isArray(lines) ? lines : [];
  const tail = all.slice(-BOARD_JOB_LINES);
  // The page-left-behind count is the CARD's own (lib/jobs.js summary), plus whatever this pane cuts on top of it: a
  // card the jobs read already paged must not read as a card that never had console lines.
  const already = Number(job.linesOmitted) || 0;
  return { ...rest, lines: tail, linesOmitted: already + (all.length - tail.length) };
}

function boardJobs(list) {
  return (Array.isArray(list) ? list : []).map(boardJob);
}

// ---- THE BOARD'S BUILD, IN TWO HALVES, AND THE TURN IT GIVES BACK (queue row 1641) ----------------------------
//
// WHAT THE TWO HALVES ARE. `snapshotCore` is the store's board plus every per-row overlay the page draws from a row
// (todos, initiatives, collisions, descriptions, locks, releases, the owner, the round, the kind, the review lane).
// `snapshotPanes` is the rest of the payload - the job cards, approvals, the assistant's state, hosts, the tree list,
// the spawn block - which is where the megabytes are and which no row overlay reads. They were one function, so the
// longest single synchronous stretch the panel ever runs was the whole assembly (688-924 ms measured on the live
// board, 2827 ms at its worst, and the brief from the stalled host recorded 5300 ms). The split exists so the async
// build can hand the loop a turn between them: the event loop is never held for the whole build, and the two phases
// are timed separately so /api/diagnostics says which one grew.
//
// THEY ARE ONE PIECE OF WORK IN THE SYNCHRONOUS PATH, byte for byte: the panes' KEYS are in the core object's literal
// below with null placeholders and are filled by the pane steps, so the object's key order - which the frame's parts
// assembly keys its layout on (lib/frame-parts.js) - is the same whichever path built it, and no decorator reads a
// pane (each one folds `snap.projects` only).
//
// EACH HALF IS AN ORDERED LIST OF STEPS, NOT A NESTED CALL (queue row 1641, item 4). The decorator chain used to be one
// expression, which is one unbroken hold on the loop from the store's board to the last overlay; the repairs that matter
// here are not the total (688-924 ms measured) but the single stretch, and nothing inside a nested expression can give
// the loop a turn. As a list, the async build can await between two steps, so a request that arrived during the build is
// answered after the next step instead of after the whole assembly. A step that is long INSIDE ITSELF yields its own
// slices instead (withTodos is a generator, queue row 1655; drainStep and drainStepAsync below are the two drivers).
// The ORDER is the nested call's own, step for step: live agents, tree names, locks, descriptions, todos, releases, the
// refresh journal, then the row overlays from the tree's kind to the review lane (applied last of all, so a row's
// delivery is on the row whenever a snapshot leaves here - nothing above can strip the field).
const SNAPSHOT_CORE_STEPS = [
  ["live agents", withLiveAgents],
  ["tree names", withTreeNames],
  ["locks", withLocks],
  ["descriptions", descriptions.withDescriptions],
  ["todos", withTodos],
  ["releases", withReleases],
  ["refresh journal", withRefreshJournal],
  ["tree kinds", withTreeKinds],
  ["parent lines", withParentLines],
  ["initiatives", withInitiatives],
  ["assistant owners", withAssistantOwners],
  ["round names", withRoundNames],
  ["reviews", withReviews],
  ["collisions", withCollisions],
  ["turnover refs", withTurnoverRefs],
];

// The store's own board, plus the panes' keys as nulls: a placeholder rather than a missing key keeps the frame's
// layout stable across the two build paths (see the note above).
function snapshotCoreBase() {
  return {
    ...store.snapshot({ settings: settingsOut() }),
    paths: null,
    jobs: null,
    turnLatencyPool: null,
    treeList: null,
    approvals: null,
    remoteWrites: null,
    assistant: null,
    hosts: null,
    skipped: null,
    scanRoots: null,
    spawn: null,
  };
}

// A STEP MAY BE A GENERATOR (queue row 1655). A decorator whose own loop over every tree is long cannot give the loop
// back from BETWEEN two steps, so a step that knows it is long yields its own slices instead. The synchronous path
// drains the iterator to the end; the asynchronous one (snapshotBodyAsync, below) hands the loop back between slices
// through the same yield budget every other step pays. A plain step returns the snapshot itself and is unchanged.
function drainStep(step, snap) {
  const out = step(snap);
  if (!out || typeof out.next !== "function") return out;
  // The decorators write onto the store's OWN row objects, so a slice carries no value the caller needs: what a yield
  // buys here is a turn of the loop, not a partial snapshot.
  for (const _ of out) {
    /* one slice, applied in place */
  }
  return snap;
}
async function drainStepAsync(step, snap, yieldTo) {
  const out = step(snap);
  if (!out || typeof out.next !== "function") return out;
  for (const _ of out) {
    await yieldTo();
  }
  return snap;
}

function snapshotCore() {
  let snap = snapshotCoreBase();
  for (const [, step] of SNAPSHOT_CORE_STEPS) snap = drainStep(step, snap) || snap;
  return snap;
}

// The panes, assigned into the core object in the order its literal declared them: one step per pane, with the same
// calls `snapshotBody` always made, so the spliced bytes and the built bytes are the same bytes.
//
// EVERY STEP IS HANDED THE PASS: `step(snap, ctx)`, where `ctx` is the one object a single build may carry between two
// of its steps (queue row 1692). It is created per build - `snapshotBody` and `snapshotBodyAsync` each make their own -
// so two builds in flight cannot read each other's values, which is the whole reason the jobs list below rides here
// instead of on a module variable: a route that asks for a list while a build is yielding must build its own.
const SNAPSHOT_PANE_STEPS = [
  ["paths", (snap) => { snap.paths = pathsInfo(); }],
  // THE JOB CARDS AND PROVIDER'S PACE (queue row 1286): `turnLatencyPool` is the median and p95 of the completed turn
  // gaps across the LIVE runs, computed by lib/turn-latency.js from the same records the cards are drawn from. Served
  // beside the jobs so the header figure and the cards cannot disagree, and so the page prints a measured number
  // instead of computing a second one.
  //
  // AND THE ONE LIST THIS PASS IS BUILT FROM (queue row 1692). `ctx.summaries` is the untrimmed list the pane's own
  // cards are cut from, kept for the approvals step below: `assistant.state()` needs the same run cards four times
  // over (the roster's `live` flag, `assistantLive`, and the digest's items and head), and a V8 profile of this pass on
  // a live-size board put 82% of the pass inside those four repeats. The page is served the cut list as it always was.
  ["jobs", (snap, ctx = {}) => { ctx.summaries = jobs.list(); snap.jobs = boardJobs(ctx.summaries); snap.turnLatencyPool = turnLatencyPoolNow(); }],
  // The tree list this response carries, and whether it is the CACHED one (lib/tree-cache.js): the pages that used to
  // open with no rows at all now open on the board the last scan had, marked as cached.
  ["tree list", (snap) => { snap.treeList = treeListInfo(); }],
  // The transport's queue AND the approvals a run is parked on, one list (lib/approval-feed.js): the dock draws a card
  // per entry, and a live run's answerable request used to be missing from here. THE PANEL'S OWN PERMISSION REQUESTS
  // ride beside them (a push a worker's guard parked, a merge the panel itself wants to write to a remote for), and the
  // assistant's own state (its scratchpad, its open alerts and its thread id), so a reload comes back to the same open
  // question and the same conversation.
  ["approvals", (snap, ctx = {}) => {
    snap.approvals = approvalFeed({ approvals, jobs });
    snap.remoteWrites = remoteWrites.state();
    // THE PASS'S OWN RUN CARDS, NOT FOUR MORE READS OF THEM (queue row 1692). A step that runs before "jobs" (or a
    // caller that skips it) hands nothing in, and `state()` then builds its own list exactly as it always did.
    snap.assistant = assistant.state({ jobs: ctx.summaries });
  }],
  // Where the board's links go: the host records a reader can choose from, plus what each project resolves to right
  // now. One object, because the header's chip and the Discover strip must read the same answer.
  ["hosts", (snap) => {
    snap.hosts = { ...hosts.state(), projects: Object.fromEntries(registry.projects.map((p) => [p.name, hosts.view(p)])) };
    snap.skipped = registry.skipped;
    snap.scanRoots = config.scanRoots || [];
  }],
  ["spawn", (snap) => {
    snap.spawn = {
      // Spawning is no longer "is there a hermes.exe on this box": it is "the gateway's api_server is reachable and
      // keyed". The panel probes and reports, instead of assuming.
      transport: jobs.transportInfo(),
      defaultCwd: config.defaultCwd,
      maxRuntimeSeconds: jobs.maxRuntimeSeconds,
      projects: registry.projects.map((p) => ({ name: p.name, path: p.path, activityAt: p.activityAt || null, empty: Boolean(p.empty) })),
    };
  }],
];

function snapshotPanes(snap, ctx = {}) {
  for (const [, step] of SNAPSHOT_PANE_STEPS) step(snap, ctx);
  return snap;
}

function snapshotBody() {
  // ONE PASS, ONE CONTEXT (queue row 1692): the same object every step of this build may read from.
  return snapshotPanes(snapshotCore(), {});
}

// A turn back to the loop, promised. `setImmediate` runs after the current turn's I/O callbacks are registered and
// before timers, which is the seam a build wants: whatever request is queued gets its turn before the next step runs.
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));
// HOW LONG A BUILD MAY HOLD THE LOOP BEFORE IT MUST GIVE IT BACK (queue row 1641, item 4). A yield after every step
// would be 26 hops for a build that takes 12 ms - all overhead - and still no bound on a single step that takes 300 ms.
// A budget does both: the build yields once it has been holding the loop for 12 ms since its last turn, so a quick
// build pays the hops it needs (usually none) and a slow one gives the loop back about eighty times a second. The
// second half of the rule is the thrash guard: a build that yields while a write keeps invalidating it would never
// commit, so the coalescer's round cap (SNAPSHOT_BUILD_ROUNDS) is what ends a build the fleet will not let finish.
const BUILD_YIELD_MS = 12;
function createBuildYielder() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < BUILD_YIELD_MS) return;
    await yieldTurn();
    since = performance.now();
  };
}

// THE SAME BUILD, IN MANY TURNS. This is what the coalesced commit and the refresh floor pay (queue row 1641): the core
// pass step by step, the panes step by step, with a turn handed back whenever a step has spent the yield budget. The
// object is the same one `snapshotBody` returns, filled in place and in the same order, so nothing downstream can tell
// which path built it - and the synchronous path is still one unbroken call, for the caller that cannot await.
async function snapshotBodyAsync() {
  const yieldTo = createBuildYielder();
  const coreStartedAt = performance.now();
  let snap = snapshotCoreBase();
  // ONE STEP AT A TIME, WITH THE LOOP HANDED BACK BETWEEN TWO (queue row 1641, item 4), AND INSIDE THE ONE LONG ONE
  // (queue row 1655). A plain step is measured through measure(); a generator step (withTodos) is drained slice by
  // slice here, with a turn handed back after each, and the phase is timed by hand because no single measure() call can
  // hold a phase that awaits inside itself (syncTiming.note is documented for exactly that).
  for (const [name, step] of SNAPSHOT_CORE_STEPS) {
    const startedAt = performance.now();
    snap = (await drainStepAsync(step, snap, yieldTo)) || snap;
    syncTiming.note(`snapshot step ${name}`, performance.now() - startedAt);
    await yieldTo();
  }
  syncTiming.note("snapshot core", performance.now() - coreStartedAt);
  const paneStartedAt = performance.now();
  // ONE CONTEXT FOR THE PANES OF THIS BUILD (queue row 1692): the jobs step puts this pass's run cards in it and the
  // approvals step reads them, so the frame is built from one list rather than five.
  const ctx = {};
  for (const [name, step] of SNAPSHOT_PANE_STEPS) {
    const stepStartedAt = performance.now();
    step(snap, ctx);
    // WHICH PANE STEP GREW, NAMED (queue row 1692): the core steps have been noted one by one since row 1641, and a
    // pane's total that names no step is a number nobody can move - the pass this row cut was 82% one step, and the
    // ledger could not say which. Same shape, same ring, as `snapshot step <name>` above.
    syncTiming.note(`snapshot pane ${name}`, performance.now() - stepStartedAt);
    await yieldTo();
  }
  syncTiming.note("snapshot panes", performance.now() - paneStartedAt);
  return snap;
}

// The series rides the heartbeat WHEN IT MOVED: the page would otherwise wait for its own two-minute anti-entropy
// read to see a new sample, and a reader watching a dip wants the number current within a tick. One frame a minute
// carries the bounded payload; the other eleven say nothing extra.
let epsHeartbeatAt = null;
const heartbeat = setInterval(() => {
  for (const res of clients) {
    if (res && (res.destroyed || res.writableEnded)) clients.delete(res);
  }
  if (!clients.size) return;
  const payload = { at: new Date().toISOString(), stats: scheduler.stats, pool: { inFlight: pool.inFlight, queued: pool.queued } };
  const eps = store.stats.eps || null;
  const newest = eps && eps.current ? eps.current.at : null;
  if (newest && newest !== epsHeartbeatAt) {
    payload.eps = eps;
    epsHeartbeatAt = newest;
  }
  const frame = `event: heartbeat\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    if (!writeClientFrame(res, frame, { clients, metrics: streamMetrics })) {
      logger.debug(`stream: heartbeat write failed — client dropped (${clients.size} streaming)`);
    }
  }
}, 5000);

// ---- the model menu's prices, kept warm without ever blocking a read ---------------------------
// The dropdown reads a cache file and nothing else, so the one thing that can refresh it is a
// gateway call, and that call re-fetches every provider's live list. It is therefore deliberately
// rare: at most one attempt per process minute, and only while the panel has no prices at all or has
// not regenerated them for over a week. A press in Settings (POST /api/models/refresh) is the
// deliberate path and is never throttled.
const MODEL_PRICING_WARM_MS = 7 * 24 * 60 * 60 * 1000;
let modelPricingWarm = null; // the in-flight warm, so a burst of page loads starts exactly one
let modelPricingWarmTriedAt = 0;
function warmModelPrices(cfg, catalogue) {
  if (modelPricingWarm) return;
  const ageSeconds = catalogue?.pricingAge;
  const stale = !Number.isFinite(ageSeconds) || ageSeconds * 1000 > MODEL_PRICING_WARM_MS;
  if (!stale || Date.now() - modelPricingWarmTriedAt < 60_000) return;
  modelPricingWarmTriedAt = Date.now();
  modelPricingWarm = refreshModelCatalogue({
    home: hermesHome(),
    pricingFile: cfg.modelPricingFile,
    door: jobs.panelDoor(),
    log,
  })
    .catch((e) => log(`model prices: the background warm failed — ${String((e && e.message) || e)}`))
    .finally(() => {
      modelPricingWarm = null;
    });
}

const cleanPath = (s) => String(s || "").replace(/\\/g, "/").replace(/\/+$/, "");

// Removing a worktree's folder - the Recycle Bin attempt, the retry for a folder a process still holds, and
// the question of whether the panel itself is what holds it - lives in lib/worktree-remove.js with the rest of
// the act, because the answer a CHECKING agent gives ends in the same removal.

// The Hermes sessions the scheduler attributes to one worktree row — the same attribution the row's
// own "Hermes session open here but idle" claim is built from, so this list can never offer a session
// the row does not already say it has.
async function sessionsForRow(target) {
  const roots = await scheduler.sessionRoots();
  return roots.get(cleanPath(target).toLowerCase()) || [];
}

// ---- the double-check agent a row's ⟳ may offer ----------------------------------------------
// The cheap pass can see that a verdict moved, that a commit's words match an open TODO item, or that a description no
// longer names the branch — it cannot READ the tree. This is the one agent that can: it starts IN that worktree, with
// the panel's own refusal rules (gateway usable, tree is a checkout, nothing live already holding it), and its brief is
// the three questions the row could not answer by itself. The TODO block and the "Work in …" sentence are appended by
// lib/jobs.js, so the list it must reconcile is the one with the ids the panel reads back.
function refreshAgentPrompt(project, row, evidence = []) {
  const base = row.baseRef || project.mainBranch || "the base branch";
  return [
    `Double-check this worktree's row on the board. The panel's ⟳ re-read the tree a moment ago and found: ${evidence.length ? evidence.join(" · ") : "nothing that moved"}.`,
    "",
    "Read the tree yourself and answer three questions. Do not take the row's word for any of them.",
    `1. MERGE STATE — run \`git status --porcelain=v2 --branch\` and \`git log --oneline ${base}..HEAD\` (and \`git cherry ${base} HEAD\` if it helps). Say whether the row's verdict (${row.verdict || "unknown"}) and its ahead/behind counts are right, and whether anything is modified or untracked.`,
    "2. TODO — the list in your brief is this tree's. Close ONLY the items your own reading of the commits and the files those commits touched actually finishes, and write them as `TODO DONE <id>` on their own line in your final message. Add anything the tree shows is still missing as `TODO ADD <text>`. Never close an item you cannot point at a commit or a file for.",
    "3. DESCRIPTION — the row says what this branch was started to do. Answer in one line whether that is still true of the work in the tree, and what it should say if it is not. Do not rewrite it in any file; the panel owns that text.",
    "",
    "Change nothing else: no commits, no push, no merge, and no edits beyond what a TODO item is about. Finish with the three answers, then your TODO lines.",
  ].join("\n");
}

// Start it. Every gate is re-answered here rather than trusted from the click: the row is still a row, nothing live holds
// the tree, and the gateway is usable.
async function startRowRefreshAgent(project, row, evidence = []) {
  const busy = liveRunIn(jobs.list(), row.path, { isLive: isLiveJobStatus });
  if (busy) return { ok: false, status: 409, error: `an agent is running in that worktree (${busy.id})` };
  const prompt = refreshAgentPrompt(project, row, evidence);
  try {
    const job = await spawnFeature.assistantSpawnRun({
      prompt,
      existing: true,
      target: row.path,
      project: project.name,
      origin: { kind: "row-refresh", project: project.name, path: row.path, evidence: evidence.slice(0, 8) },
    });
    log(`row refresh: started ${job.thread || job.id} in ${row.path} to double-check its TODO, description and merge state`);
    return { ok: true, job };
  } catch (e) {
    return { ok: false, status: 400, error: String((e && e.message) || e) };
  }
}

const bootConfigJson = JSON.stringify(config);
let bootPassCanSatisfyReload = true;
let bootPassFinishedAt = 0;
let resolveBootPass;
const bootPass = new Promise((r) => {
  resolveBootPass = r;
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname;
  // THE LAST NAMED THING BEFORE A HOLD (queue row 1661). A request entering the dispatcher is the most common answer
  // to "what did the loop start doing just before it stopped running", and it costs one push into a bounded ring. The
  // stream is excluded (a long-lived attach is not work), and so are static assets (a page fetching its own CSS is
  // never what held the loop). This is a breadcrumb, not a phase: it claims no span and no coverage.
  if (route.startsWith("/api/") && route !== "/api/stream") syncTiming.mark(`route ${req.method} ${route}`);
  // The path exactly as it arrived. A WHATWG URL resolves `..` segments, so `route` holds none of
  // them by the time a handler sees it — and the static route is the one handler that has to see
  // them, because its containment check is what refuses a path that climbs out of the root it
  // named. A request in absolute form (a proxy's `GET http://host/path`) is not a path at all, so
  // that shape falls back to the parsed one.
  const rawRoute = String(req.url || "").split("?")[0];
  const staticRoute = rawRoute.startsWith("/") ? rawRoute : route;
  // How long this request took, and which ones the page can feel: below the threshold it is one
  // `debug` line; at or above it, one `warn` and a slot in the ring /api/diagnostics serves.
  // `/api/stream` is excluded — it is a long-lived attach, not a request taking minutes.
  const reqStartedAt = process.hrtime.bigint();
  // The same exclusion is the scheduler's signal (lib/interactive-traffic.js): every /api request except the stream
  // counts while it is in flight, so a heavy scan can stand aside. Static assets never count - the page waiting on the
  // board is the /api read, not the CSS it already has. `close` is the second end for a request that never finishes
  // (a client that goes away); the guard makes finish+close one decrement.
  const interactiveRequest = countsAsInteractive(route);
  let interactivePending = interactiveRequest;
  const endInteractiveRequest = () => {
    if (!interactivePending) return;
    interactivePending = false;
    interactiveTraffic.markRequestEnd();
  };
  if (interactiveRequest) interactiveTraffic.markRequestStart();
  res.once("close", endInteractiveRequest);
  res.once("finish", () => {
    endInteractiveRequest();
    if (route === "/api/stream") return;
    const ms = Number(process.hrtime.bigint() - reqStartedAt) / 1e6;
    if (ms >= config.logging.slowRequestMs) {
      slowRequests.push({ at: new Date().toISOString(), method: req.method, route, ms: Math.round(ms) });
      if (slowRequests.length > SLOW_REQUESTS_KEPT) slowRequests.shift();
      logger.warn(`slow request: ${req.method} ${route} took ${Math.round(ms)}ms`);
    } else {
      logger.debug(`${req.method} ${route} ${Math.round(ms)}ms`);
    }
  });
  // ---- the polled reads: answered from the cache, or made to WAIT for the read already running ----------------
  // This sits above the mount table so every route in READ_CACHE_ROUTES is answered here, by prefix or by the board's
  // own chain alike. A hit is the bytes the last poll wrote and costs no scan; a join is the promise of the read that is
  // running now, so a second poll during a slow one waits instead of adding a second scan to the same loop. A write
  // lands below and clears every answer held, because a body written before it describes a store that has moved.
  // A CACHED ANSWER MUST NOT WIDEN WHO MAY READ IT. /api/thinking and /api/tool-results refuse a caller that is off this
  // machine and does not carry the panel token, and a cache hit is an answer with no route behind it to ask. The same
  // door is consulted first here; a caller it refuses falls through to the route, whose own refusal is the one sent.
  const cachedRouteWantsToken = route === "/api/thinking" || route === "/api/tool-results";
  // A GET is never a write: a read refused by the token door above still changes nothing, so it must not clear the cache.
  const cacheReadable = req.method === "GET" && (!cachedRouteWantsToken || authorised(req, config.token));
  if (cacheReadable) {
    // The gate answers some requests before the try below, so it has its own net: a cache that cannot answer must never
    // be the reason a read fails. Anything it throws is a log line and the request carries on to its route.
    let plan = null;
    // THE KEY THIS READ IS ANSWERED UNDER. A route in `READ_CACHE_PATH_ONLY` reads no query parameter, so its key is
    // the path and an appended `?since=0` answers the bytes already held instead of rebuilding the list.
    const cacheUrl = READ_CACHE_PATH_ONLY.has(route) ? new URL(route, "http://localhost") : url;
    try {
      plan = readCache.begin(route, cacheUrl);
    } catch (err) {
      log(`read cache: ${route} could not be looked up (${String((err && err.message) || err)}); answering from the route`);
      plan = null;
    }
    if (plan && plan.kind === "hit") {
      res.setHeader("x-wag-read-cache", "hit");
      return sendJsonText(res, 200, plan.text);
    }
    if (plan && plan.kind === "join") {
      const text = await plan.promise;
      if (typeof text === "string") {
        res.setHeader("x-wag-read-cache", "join");
        return sendJsonText(res, 200, text);
      }
      // The read this request waited on never answered (it failed, or a write landed while it ran): this request
      // builds for itself, and its answer is the one that gets stored.
      const again = readCache.begin(route, cacheUrl);
      if (again && again.kind === "build") res.__wagReadCapture = again.capture;
    } else if (plan && plan.kind === "build") {
      res.__wagReadCapture = plan.capture;
    }
  // Non-mutating/telemetry POSTs and failed 4xx/5xx responses never mutate the polled read stores, so only successful
  // writes clear the read cache (and before writeHead sends headers so the caller's follow-up GET sees the invalidation).
  } else if (
    req.method !== "GET" &&
    req.method !== "HEAD" &&
    req.method !== "OPTIONS" &&
    !READ_CACHE_EXEMPT_WRITES.has(route)
  ) {
    let notedWrite = false;
    const noteWriteOnce = (code) => {
      if (notedWrite) return;
      if (code >= 200 && code < 400) {
        notedWrite = true;
        readCache.noteWrite();
      }
    };
    const origWriteHead = res.writeHead;
    res.writeHead = function patchedWriteHead(statusCode, ...rest) {
      noteWriteOnce(Number(statusCode));
      return origWriteHead.call(this, statusCode, ...rest);
    };
    res.once("finish", () => noteWriteOnce(Number(res.statusCode)));
  }
  if (req.method === "POST" && route !== "/api/reload") {
    bootPassCanSatisfyReload = false;
  }
  try {
    // ---- the prefixes mounted from the table above ------------------------------------------------
    // One module owns each prefix's routes, its transitions and its wire shape (routes/assistant-queue.js for the
    // queue); this handler asks the table first because each mount's own guard is a string compare. A path that does
    // not start with a row's prefix cannot be that row's, so the skip is a fast path and not a rule; `false` means
    // "not mine" and falls through to the board.
    for (const mount of PREFIX_MOUNTS) {
      if (!route.startsWith(mount.prefix)) continue;
      if (await mount.handles(req, res, route, url)) return;
    }
    // THE WRONG NAME A ROW READ IS ASKED FOR ANSWERS WITH THE RIGHT ONE (queue row 1735). Every brief on this board
    // opens with "read row N first" and none of them named the door, so a worker guessed `/api/queue`: on the live panel
    // at 127.0.0.1:7331 that answered 404 while /api/state and /api/jobs both answered 200, and the worker's own close
    // reads "I never read row 1711's text: /api/queue 404s on this panel (only /api/state answered), so my understanding
    // of the row comes from the brief and the commit message". A 404 is still the honest status - nothing is mounted
    // here - but the body now carries the door that IS mounted and the one-row recipe, so the guess teaches the read
    // instead of ending it. This is NOT a second door: the queue is mounted once, above, and this block answers only
    // the guessed path, with no row, no page and no queue in it.
    if (route === QUEUE_GUESS_PATH || route === `${QUEUE_GUESS_PATH}/`) {
      return sendJson(res, 404, {
        ok: false,
        error: `no route ${route} - the queue is read at GET ${QUEUE_PATH}`,
        door: QUEUE_PATH,
        recipe: `one row: GET ${QUEUE_PATH}?assistantId=<id>&row=<n>`,
        rows: `every queue: GET ${QUEUE_PATH}, each carrying its own assistantId`,
      });
    }
    // …and the ticket watch's one door, beside the queue's routes: it wakes the assistant that owns a ticket list.
    if (await ticketWatchRoutes(req, res, route, url)) return;

    // The assistant reset's control-plane write: `POST /api/assistants/:id/reset`, dry or real. The module owns the
    // path match, the 409 refusals, the resolve-unknown loop and the local clearing; this handler only asks it first,
    // exactly as it asks the queue's routes.
    if (await resetRoutes(req, res, route, url)) return;

    // The task pipeline window's own read, beside the queue's routes: one row's stages, resolved against the bundle.
    if (await pipelineWindowRoutes(req, res, route, url)) return;

    // …and the catalogue its assignment control draws: the bundle's pipelines, their stages in order.
    if (await pipelineCatalogueRoutes(req, res, route, url)) return;

    // …and the one write that changes it: a studio export appended to the bundle by pipeline id.
    if (await pipelineBundleImportRoutes(req, res, route, url)) return;

    if (route === "/api/health") {
      return sendJson(res, 200, { ok: true, host: config.host, projects: registry.projects.map((p) => p.name), settings: settingsOut(), clients: clients.size });
    }

    // What the page's own recorder sends (public/perf-log.js): the console warnings/errors and uncaught errors it
    // would otherwise lose when the tab is reloaded. A diagnostic ingest with a fixed cost, so it needs no write
    // token — a recorder that failed silently on a token-protected panel would defeat the point. The bounds live in
    // lib/client-log.js; the answer carries the counters so a page can tell what was accepted.
    if (route === CLIENT_LOG_PATH && req.method === "POST") {
      // JSON is what the page sends (fetch and a sendBeacon Blob both set it). Requiring it means a plain form on
      // another origin cannot drive-by the ring: a cross-origin form cannot set this header without a preflight,
      // and the panel answers no preflight for it.
      const type = String(req.headers["content-type"] || "").toLowerCase();
      if (!type.startsWith("application/json")) {
        return sendJson(res, 415, { ok: false, error: "client log entries are JSON" });
      }
      const body = await readBody(req, 16 * 1024);
      return sendJson(res, 200, { ok: true, ...clientLog.record(req.socket?.remoteAddress || "unknown", body) });
    }

    // What the panel knows about its own health, in one read: the loop's worst stall in the last
    // minute and ten, the slow requests the page felt, the stream counters and the pass running
    // now. This exists so "the page froze" has numbers to read instead of a stopwatch and a guess.
    if (route === "/api/diagnostics" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        pid: process.pid,
        uptimeSeconds: Math.round(process.uptime()),
        logLevel: logger.level,
        activity: currentActivity(),
        // The scheduler class this process holds right now (queue row 1293), beside the loop-lag stats measured under
        // it: a stall line and a priority read from the same process in the same request are the two halves of the
        // evidence that a stall was the host's choice rather than the code's.
        priority: processPriorityReport(),
        loopLag: loopLag.stats(),
        // THE HOLDS THE PANEL CANNOT SEE ANY OTHER WAY (queue row 1661): every gap at or over 500 ms, with the phase
        // open when it began, how much of it any phase covered, the classification and CPU the sampler measured, and
        // `finding: true` for one that nothing named. `gate.met` is the exit gate's own statement.
        holds: holds.stats(),
        syncPhases: syncTiming.stats(),
        scanQueue: pool.stats(),
        // The two halves of the yield: what the page has waiting on the loop right now, and what the heavy-scan gate
        // did about it (deferred attempts, attempts admitted by the aging rule, heavy scans holding a slot).
        interactive: interactiveTraffic.snapshot(),
        scanYield: scheduler.scanYieldStats(),
        // The polled reads (lib/read-cache.js): how many polls were answered from a held answer, how many waited for a
        // read already running, and how many actually scanned. Hits and joins at 0 under pollers means every poll scans.
        readCache: { ...readCache.stats(), routes: readCache.table() },
        snapshot: snapshotCache.stats(),
        // The state-directory writer for the assembled board (createSnapshotFile, queue row 1312): the throttle in
        // force and what it refused, so a quiet panel writing nothing is a readout rather than a claim.
        snapshotFile: snapshotFile.stats(),
        board: boardCache.stats(),
        // THE COALESCER (queue row 1819): how many marks the frames and store emits made, how many of them became a
        // generation bump, how many marks the busiest single bump absorbed, and which emitters the marks came from.
        // `bumps` is the number the caches' own `invalidations` now follows, so a bump per frame would read as
        // marks == bumps and a working coalescer reads as marks in the thousands against a bump every floor.
        invalidator: snapshotInvalidation,
        // THE COALESCER (queue row 1641): how many builds this process started for a burst of writes, and whether one is
        // running now. A write that arrives mid-build marks the change instead of starting a second build, so a scan
        // storm reads as rounds ~= 1 with inFlight true rather than as one build per frame.
        buildCoalescer: snapshotBuildStats(),
        // THE FRAME AS PARTS (queue row 1352): how many project blobs the last build re-made and how many it reused, for
        // each of the two frames. `lastRebuilt` names them, so "one project moved and 131 were reused" is a readout
        // rather than an inference from a build time.
        frameParts: { snapshot: snapshotFrameParts.stats(), board: boardFrameParts.stats() },
        slowRequests: { thresholdMs: config.logging.slowRequestMs, kept: slowRequests.length, recent: slowRequests.slice(-10) },
        client: { ...clientLog.snapshot(), file: { path: clientLogFile.file, bytes: clientLogFile.size() } },
        stream: { clients: clients.size, ...streamMetrics },
        memoryMB: Math.round(process.memoryUsage().rss / 1048576),
        memory: memoryReport(),
        retained: retainedSizes(),
        activityCaches: activityStats(),
        memoryWatch: memoryWatch.stats(),
      });
    }

    // A KNOWN BLOCK, ON DEMAND, AND ONLY WHERE THE PANEL WAS BOOTED TO EXPECT ONE (queue row 1661). The finder's claim
    // is that it records a hold the phase wrapper never saw - and that claim cannot be proved on a panel where nothing
    // happens to block. So a sandbox asks for one: a busy-wait of `ms`, wrapped in a phase when the caller names one,
    // and the finder's answer comes back with it. A panel not booted with `holdProbe: true` answers 404, so the
    // reader's own panel has no such door and the sandbox has to be told to keep it.
    if (route === "/api/diagnostics/hold-probe" && req.method === "POST") {
      if (config.holdProbe !== true) return sendJson(res, 404, { error: "this panel was not booted with holdProbe: true" });
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const ms = Math.max(100, Math.min(5_000, Number(body?.ms) || 600));
      const phase = body?.phase ? String(body.phase).slice(0, 40) : null;
      const spin = () => {
        const until = performance.now() + ms;
        while (performance.now() < until) {
          /* hold the loop on purpose: this exists to be seen, never to be useful */
        }
      };
      const startedAt = new Date().toISOString();
      if (phase) syncTiming.measure(phase, spin);
      else spin();
      // The sampler notices a hold on its next tick (250 ms) and the finder records it then, so the answer waits one
      // tick plus a margin rather than racing it.
      await new Promise((r) => setTimeout(r, 800));
      const after = holds.stats();
      return sendJson(res, 200, { ok: true, ms, phase, startedAt, recent: after.recent.slice(-3), gate: after.gate });
    }

    // The build this process is serving: the page carries the version it loaded with, polls this,
    // and offers (or takes) a reload when the two part company. A read, like every other GET here.
    //
    // The chip's expanded panel reads the same answer: `restart` is what a reload would put into
    // service (the checkout's number now, and the bundle hash being served), and `releases` is the
    // changelog's top non-docs bullet for every release in (since, restart.semver]. `since` is the
    // release the TAB is running, which only the tab knows - the shell stamps it - and it is absent
    // from a page served before this panel carried the number, in which case only the disk release
    // is named. The changelog is parsed once per revision of the file, never once per poll.
    if (route === "/api/build" && req.method === "GET") {
      const info = await build.info();
      const restart = packageVersion();
      const notes = await releaseNotes.between(url.searchParams.get("since"), restart);
      return sendJson(res, 200, {
        ...info,
        semver: VERSION,
        restart: { semver: restart, version: info.version },
        since: notes.since,
        releases: notes.releases,
        changelog: { state: notes.state, mtime: notes.at },
        // THE BOOT PASS, WHERE THE PANEL CAN SEE IT (queue row 1246). `boot timing:` used to be a stdout line only, so
        // the next reader asking why a restart is slow had no answer in the page they were holding. `boot.bootMs` and
        // its phase split are the boot that actually ran in this process, and `boot.slices` says whether it shared the
        // loop; `remotes` is the fetch backoff's book (lib/remote-status.js), so a repo that is stale because its
        // remote resets the handshake says so here, with its failure count, instead of in a log line.
        boot: bootTimingOf(scheduler),
        remotes: remoteStatus.snapshot(),
        // THE CLASS THIS PROCESS RUNS AT (queue row 1293). `before` is what the boot inherited, `after` what the OS
        // reported right after the claim, and `now` a live read taken for THIS request - so "is the panel at NORMAL"
        // is answered by the OS rather than by a boot line somebody has to find. `refused` names the error when the
        // host would not let the process raise its own class.
        priority: processPriorityReport(),
      });
    }

    // The checkout's own changelog: what Settings → Updates draws under the build row. One file at the panel
    // root, read only as far as the tab needs, and the limit is the tab's — capped so a hand-edited URL cannot
    // ask the server to format all 251 releases. The THREE states are distinct on purpose: `ok` (headings
    // parsed), `empty` (the file is there and carries none) and `missing` (there is no file) are different
    // things to a reader, and a blank box says none of them.
    if (route === "/api/changelog" && req.method === "GET") {
      const limit = changelogLimitFrom(url.searchParams.get("limit"));
      const file = path.join(HERE, CHANGELOG_FILE);
      const answer = (state, reason, info = null, sections = []) => ({
        file: CHANGELOG_FILE,
        path: file,
        limit,
        cap: CHANGELOG_MAX,
        serving: VERSION,
        state,
        reason: reason || null,
        mtime: info ? info.mtime.toISOString() : null,
        size: info ? info.size : null,
        sections,
      });
      let info;
      try {
        info = await stat(file);
      } catch (e) {
        const missing = e && e.code === "ENOENT";
        return sendJson(
          res,
          200,
          answer(
            missing ? "missing" : "unreadable",
            missing
              ? `${CHANGELOG_FILE} is not in the panel's root (${HERE})`
              : `cannot read ${CHANGELOG_FILE}: ${String((e && e.message) || e)}`,
          ),
        );
      }
      let sections = [];
      try {
        sections = parseChangelogSections(await readChangelogHead(file, limit, info.size), limit);
      } catch (e) {
        return sendJson(res, 200, answer("unreadable", `cannot read ${CHANGELOG_FILE}: ${String((e && e.message) || e)}`, info));
      }
      const reason = sections.length
        ? null
        : `${CHANGELOG_FILE} is ${info.size} bytes and carries no "## vX.Y.Z — date · N commits" heading`;
      return sendJson(res, 200, answer(sections.length ? "ok" : "empty", reason, info, sections));
    }

    if (route === "/api/config") {
      return sendJson(res, 200, {
        ...settingsOut(),
        ...(await scanRootsOut()),
        projects: registry.projects.map((p) => ({ name: p.name, path: p.path, remote: p.remote, mainBranch: p.mainBranch, activityAt: p.activityAt || null })),
      });
    }

    // ---- one pipeline document, read for the map's `?doc=` -----------------------------------------
    // public/pipeline-map.html draws a document it did not build, but a page served on this origin cannot fetch the
    // factory on :8090 (no CORS header) — so the reader's own panel does the read and hands the page the bytes with
    // the sha256 its provenance line must name. Loopback only: see lib/pipeline-doc.js for why that is the line.
    if (route === "/api/pipeline-doc" && req.method === "GET") {
      const read = await readPipelineDocument(url.searchParams.get("url"));
      return sendJson(res, read.status, read.body);
    }

    // ---- the vendored mermaid, for the flow dialog's Preview -----------------------------------------
    // public/pipeline-map.html INLINES mermaid (it is one file that must open with no network at all). The panel
    // cannot: 2.5 MB of script in the shell would be parsed on every boot. The dialog's Preview loads this route on
    // its first open instead, and it serves the SAME vendored bytes the map page inlines. The URL carries the mermaid
    // version, so an upgrade is a different URL rather than new bytes behind an old cached one.
    if (route === "/vendor/mermaid.min.js" && req.method === "GET") {
      let asset = MERMAID_ASSET;
      if (!asset) {
        try {
          const body = await readFile(path.join(HERE, "tools", "vendor", "mermaid.min.js"));
          const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`;
          asset = MERMAID_ASSET = { body, gz: null, etag };
        } catch (e) {
          log(`vendored mermaid could not be read: ${String((e && e.message) || e)}`);
          return sendJson(res, 404, { ok: false, error: "the vendored mermaid is not in this checkout (tools/vendor/mermaid.min.js)" });
        }
      }
      const head = {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        ETag: asset.etag,
        Vary: "Accept-Encoding",
      };
      const inm = String(req.headers["if-none-match"] || "");
      if (inm && inm.split(",").some((tag) => tag.trim().replace(/^W\//, "") === asset.etag)) {
        res.writeHead(304, head);
        return res.end();
      }
      if (asset.body.length > 2048 && acceptsGzip(req)) {
        if (!asset.gz) asset.gz = gzip(asset.body);
        res.writeHead(200, { ...head, "Content-Encoding": "gzip", "Content-Length": asset.gz.length });
        return res.end(asset.gz);
      }
      res.writeHead(200, { ...head, "Content-Length": asset.body.length });
      return res.end(asset.body);
    }

    // ---- the Bridge tab's one read -------------------------------------------------------------------
    // Everything the tab draws, in one answer: the process state (with bridge.env's PATH, never a value from
    // it), the Element channel's recent messages and failures, the policy, and a FRESH gateway probe. One
    // request means the four sections cannot disagree about the moment they describe.
    if (route === "/api/matrix/status" && req.method === "GET") {
      await jobs.probe();
      return sendJson(res, 200, {
        at: new Date().toISOString(),
        bridge: matrixBridge.state(),
        element: element.state(),
        policy: matrixPolicy.payload(),
        // The bridge's reminders and the read-only watches view ride in the same answer, so the pane draws the
        // connection, the policy and the list it keeps from one moment instead of four.
        reminders: matrixReminders.payload(),
        gateway: jobs.transportInfo(),
      });
    }

    // The policy store the next row consumes. GET carries the effective text (panel > environment default >
    // template), its path, its mtime and its size against the cap. POST replaces the panel's whole copy; the
    // mtime the page read travels with it, so a write made in between is a 409 rather than a lost edit, and
    // over the cap is a 413 with the numbers in it.
    if (route === "/api/matrix/policy" && req.method === "GET") {
      return sendJson(res, 200, matrixPolicy.payload());
    }

    if (route === "/api/matrix/policy" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return sendJson(res, 400, { error: "send a JSON object with a string `text` — that is the whole policy" });
      }
      try {
        return sendJson(res, 200, matrixPolicy.save(body.text, { expectMtime: body.expectMtime }));
      } catch (e) {
        const code = (e && e.code) === "policy-too-long" ? 413 : (e && e.code) === "policy-stale" ? 409 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e), ...matrixPolicy.payload() });
      }
    }

    // The bridge's OWN reminder list, beside the policy and deliberately a different file: the policy is how the
    // bridge speaks, these are things the reader asked it to remember. Distinct from an assistant's watches, which
    // are a THREAD plus a state and wake an assistant — a reminder has neither. GET is one answer: the reminders,
    // their counts, and the assistants' watches as a READ-ONLY projection (`watchesReadOnly`, and `readOnly` on
    // every row). POST is the page's write — add, complete, reopen, re-word, delete — and `MatrixRemindersStore.apply`
    // refuses any body naming a watch field BEFORE it touches the file, so this route can never become a second
    // writer for lib/assistant.js's list. 413 the list is full · 404 that id is gone · 400 every other refusal,
    // the read-only one included: a bad body is not a missing permission.
    if (route === "/api/matrix/reminders" && req.method === "GET") {
      return sendJson(res, 200, matrixReminders.payload());
    }

    if (route === "/api/matrix/reminders" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return sendJson(res, 400, {
          ...matrixReminders.payload(),
          error: 'send a JSON object — { "text": "…" } to add, { id, done: true } to complete, { id, remove: true } to delete',
        });
      }
      try {
        return sendJson(res, 200, matrixReminders.apply(body));
      } catch (e) {
        const code = (e && e.code) === "reminders-full" ? 413 : (e && e.code) === "reminder-not-found" ? 404 : 400;
        return sendJson(res, code, { ...matrixReminders.payload(), error: String((e && e.message) || e) });
      }
    }

    // The models the New-agent form offers. Read from the gateway home, not from the run stream: the
    // provider's live list is what Hermes itself fetched, and a stale one is reported as stale rather
    // than presented as truth. Each row also carries the in/out price per Mtok and the 0-10 coding
    // rating the shipped CLI picker shows — read from this panel's own cache file and NOT fetched
    // here, so opening the menu can never wait on a cold endpoint.
    if (route === "/api/models" && req.method === "GET") {
      const catalogue = modelCatalogue({ home: hermesHome(), pricingFile: config.modelPricingFile });
      warmModelPrices(config, catalogue); // fire and forget: the answer above is file-only
      return sendJson(res, 200, catalogue);
    }

    // Regenerate the menu rather than re-read it. The gateway re-fetches every authenticated
    // provider's live /v1/models list and persists it — the same file `hermes model --refresh`
    // writes, and the file the menu above lists from — and the panel then rebuilds its price/rating
    // cache from that answer, having deleted its own copy first. Both files' row counts and mtimes
    // come back with the reply, because "the press did something" is otherwise indistinguishable
    // from "the page re-read the same bytes".
    if (route === "/api/models/refresh" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      try {
        const result = await refreshModelCatalogue({
          home: hermesHome(),
          pricingFile: config.modelPricingFile,
          door: jobs.panelDoor(),
          log,
        });
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 502, { error: String((e && e.message) || e), ...((e && e.partial) || {}) });
      }
    }

    // ---- the assistant: a sentry over this board, and one thread the reader talks to ----------------
    // Every read is free of side effects; every write is authorised like the rest of the panel and
    // returns the whole assistant state so the float repaints from one answer instead of guessing.
    if (route === "/api/assistant" && req.method === "GET") {
      return sendJson(res, 200, assistant.state());
    }

    // The message board between the assistant and the agents. Deliberately NOT part of the polled state:
    // it is the whole seven-day conversation, it is only read while its tab is open, and it is built from
    // the job store and the journal on every request (no cache to prune). The cap and the window travel
    // with the answer, so the tab can say which one it is up against.
    if (route === "/api/assistant/messages" && req.method === "GET") {
      const q = new URL(req.url, "http://127.0.0.1").searchParams;
      const days = Number(q.get("days"));
      const cap = Number(q.get("cap"));
      return sendJson(res, 200, {
        messages: assistant.messages({
          ...(Number.isFinite(days) && days > 0 ? { days: Math.min(30, days) } : {}),
          ...(Number.isFinite(cap) && cap > 0 ? { cap: Math.min(2000, Math.round(cap)) } : {}),
        }),
      });
    }

    // The continuity file - the long tier of the assistant's memory, injected into every turn. GET carries
    // the text (the polled state carries only its path, size and mtime, so a 20 KB body is not re-sent on
    // every board event); PUT replaces it whole. Too big is its own status: the module raises the cap
    // refusal with the numbers in it, and 413 says "prune it" rather than "something broke".
    //
    // WHOSE COPY A PUT REPLACES IS `assistantId`, and it used to be IGNORED here: the route called `setCharter`,
    // which is Assistant #1's writer, so a save meant for Assistant #3 landed on #1's charter and cost a restore
    // (row 1209, measured 2026-12-18). It goes through `setCharterFor` now, which resolves the id EXACTLY: an id the
    // roster does not hold is a 404 naming it, never a fallback to #1, and an id-less save is a 400 naming the
    // assistants once there is more than one to choose between. A panel holding only #1 keeps the old default.
    if (route === "/api/assistant/charter" && req.method === "GET") {
      return sendJson(res, 200, { charter: assistant.charterPayload(), assistant: assistant.state() });
    }
    if (route === "/api/assistant/charter" && req.method === "PUT") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      let body;
      try {
        body = await readBody(req);
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
      try {
        const charter = assistant.setCharterFor(body.assistantId, body.text, "reader", { expectMtime: body.expectMtime });
        return sendJson(res, 200, { charter, assistant: assistant.state() });
      } catch (e) {
        // 413 prune it · 409 someone else wrote it since you read it · 404 no such assistant · 400 anything else
        // (including an id-less save with more than one assistant, which names them in the message).
        const code =
          (e && e.code) === "charter-too-long" ? 413
            : (e && e.code) === "charter-stale" ? 409
              : (e && e.code) === "assistant-unknown" ? 404
                : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }

    // ---- roles and assistants --------------------------------------------------------------------------
    // A role is {id, name, description, charter}: the job title, one line of remit, and the long tier that used
    // to belong to the panel's one assistant. `assistantId` says WHICH assistant's role and charter this is —
    // #1 by default, so every old caller keeps meaning the assistant the panel has always had.
    //
    // The library's read, by the name the brief uses (`GET /api/roles`). Metadata only: name, one line of remit and
    // the charter's size — never the text. The Role tab fetches the one charter it is showing through
    // /api/assistant/role/charter, and a list that carried six 20 KB bodies would be 120 KB on every poll.
    if (route === "/api/roles" && req.method === "GET") {
      return sendJson(res, 200, { roles: assistant.rolesList(), count: assistant.roles.length });
    }
    //
    // This is the one assistant route that carries charter TEXT, and it is fetched when the Role tab opens:
    // the polled state above carries sizes and paths only. The cap (413) and the stale save (409) are the same
    // two refusals the charter route raises, because a role's charter and an assistant's copy are written by the
    // same hand.
    if (route === "/api/assistant/role" && req.method === "GET") {
      const q = new URL(req.url, "http://127.0.0.1").searchParams;
      try {
        return sendJson(res, 200, { ...assistant.rolePayload(q.get("assistantId") || undefined), assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 404, { error: String((e && e.message) || e) });
      }
    }
    if (route === "/api/assistant/role" && req.method === "PUT") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      let body;
      try {
        body = await readBody(req);
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
      try {
        const charter = assistant.setCharterFor(body.assistantId, body.text, "reader", { expectMtime: body.expectMtime });
        return sendJson(res, 200, { charter, ...assistant.rolePayload(body.assistantId), assistant: assistant.state() });
      } catch (e) {
        // The same two refusals the charter route raises, plus the one this route can now answer honestly: an id the
        // roster does not hold is a 404 naming it (row 1209), never a save written to Assistant #1 instead.
        const code =
          (e && e.code) === "charter-too-long" ? 413
            : (e && e.code) === "charter-stale" ? 409
              : (e && e.code) === "assistant-unknown" ? 404
                : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }
    // ONE role's own text, by id: the Role tab changes its box to this text when the picker changes, and
    // the tab must not carry it around in state. GET because it changes nothing; the PUT below is the write.
    if (route === "/api/assistant/role/charter" && req.method === "GET") {
      const q = new URL(req.url, "http://127.0.0.1").searchParams;
      try {
        return sendJson(res, 200, assistant.roleCharterPayload(q.get("roleId")));
      } catch (e) {
        const code = (e && e.code) === "role-unknown" ? 404 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }
    // THE ROLE'S OWN SAVE. Until this route the library could be read (GET above), created and copied, but a role's
    // own charter had no writer: Save on the Role tab wrote an ASSISTANT's copy. The tab is a role editor now, so
    // the same path takes a PUT carrying the four fields the editor shows — name, description, prompt and charter.
    // 413 over the cap, 409 when the role moved since the read, 404 unknown, 400 anything else; every refusal is
    // the lib/roles.js writer's own message, so the tab and the store never disagree about why a save did not land.
    if (route === "/api/assistant/role/charter" && req.method === "PUT") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      let body;
      try {
        body = await readBody(req);
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
      try {
        const out = assistant.saveRole({
          roleId: body.roleId,
          name: body.name,
          description: body.description,
          prompt: body.prompt,
          text: body.text,
          expectMtime: body.expectMtime,
        });
        return sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (e) {
        const code = (e && e.code) === "role-unknown" ? 404 : (e && e.code) === "charter-too-long" ? 413 : (e && e.code) === "charter-stale" ? 409 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }
    // Picking a role changes the job title; `adopt` also replaces that assistant's copy of the charter with the
    // role's text. Two presses in the tab, one route: the server never decides to overwrite a reader's edit.
    if (route === "/api/assistant/role/pick" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.pickRole(body.assistantId, body.roleId, { adopt: Boolean(body.adopt) });
        return sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, (e && e.code) === "role-unknown" ? 404 : 400, { error: String((e && e.message) || e) });
      }
    }
    // A restart of ONE assistant's turn context: its NEXT turn is rebuilt from the role its record already carries —
    // the charter, the board digest and the queue digest go in full again — with no panel restart and no gateway call.
    // A POST because it changes state, and the whole assistant state rides back so the pane repaints from one answer.
    if (route === "/api/assistant/role/restart" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.restartRole(body.assistantId);
        return sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, (e && e.code) === "assistant-unknown" ? 404 : 400, { error: String((e && e.message) || e) });
      }
    }
    // A HARD RESTART of ONE assistant: it moves to a fresh Hermes thread — a new session id, so its next turn carries
    // none of the conversation it has been having — and drops that assistant's session-recall records, so the first
    // turn of the new session sends the charter, the board and the queue in full. The panel and the gateway are not
    // restarted, and no other assistant's thread moves. 409 when a turn is still running: the thread must not move
    // under a live run. The whole assistant state rides back, the way every other assistant route answers, so the
    // pane repaints from one truth.
    if (route === "/api/assistant/hard-restart" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.hardRestart(body.assistantId || undefined);
        return sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (e) {
        const code = e && e.code;
        return sendJson(res, code === "assistant-unknown" ? 404 : code === "assistant-live" ? 409 : 400, {
          ...(code ? { code } : {}),
          error: String((e && e.message) || e),
        });
      }
    }
    // One assistant's own profile: the default role prompt it runs on, the escalation list it would hand a subject
    // to (stored; nothing acts on it yet) and the standing wake its sentry reads. One route for all three fields
    // because they are one file beside that assistant's charter - a save of any writes that file whole, and a field
    // left out of the body keeps what the file already holds. `assistantId` defaults to #1, whose file carries only
    // these keys (its knobs stay in assistant.json). The two whitelists this route used to carry are gone: the
    // SPAWN switch is the only gate, and a tree's owner is the assistant whose turn wrote the SPAWN.
    if (route === "/api/assistant/profile" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.saveProfile(body.assistantId || undefined, {
          prompt: body.prompt,
          // The ordered escalation list. Stored and inert: the route carries it because it is one field of the same
          // per-assistant file, and nothing in the wake path reads it yet.
          escalateTo: body.escalateTo,
          // The cadence control's write: minutes between the sentry's standing looks at this assistant, 0 for none.
          // `saveProfile` normalises it with `pickWakeEvery`, so a stale page cannot store a negative or absurd
          // number, and a body without the key leaves the stored interval alone.
          wakeEveryMinutes: body.wakeEveryMinutes,
          // The queue sweep's cadence: its floor, its ceiling and the multiplier a sweep that found nothing to start
          // earns. `saveProfile` refuses an unstorable value BY NAME (never clamps, never rounds), so 0.99, 1.234
          // and a floor above its ceiling each come back as a 400 carrying the key that was refused.
          queueSweepMinMinutes: body.queueSweepMinMinutes,
          queueSweepMaxMinutes: body.queueSweepMaxMinutes,
          queueSweepBackoff: body.queueSweepBackoff,
          // The daily clock: local "HH:MM" times, at most six, that put the sweep interval back on its floor and
          // read the queue once a day. An array (or null to clear); `saveProfile` refuses a bad time or a seventh
          // entry BY NAME (lib/assistant/wake-times.js), so "6:5", "25:00" and "0630" each come back as a 400
          // carrying the key that was refused.
          wakeTimes: body.wakeTimes,
          // The gateway profile this assistant's turns run on. The pane offers only the names the live gateway
          // publishes (lib/gateway-profile.js `servedProfiles`) and this route stores the choice; whether it is
          // served is decided at use time, so an unserved name is stored and refused later by name, never swapped
          // for the default. An empty string clears the field back to the listener's own profile.
          gatewayProfile: body.gatewayProfile,
          // `dock` is deliberately NOT carried. The pane's frame is the panel's one `dockMode`, saved through
          // /api/settings/general; a stale page that still posts a per-assistant value is ignored rather than
          // written back into a file this build no longer reads it from.
        });
        return sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (e) {
        const code = (e && e.code) === "assistant-unknown" ? 404 : (e && e.code) === "profile-write-failed" ? 500 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }
    if (route === "/api/assistant/roles" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.createRole({ name: body.name, description: body.description, prompt: body.prompt, from: body.from, charter: body.charter });
        return sendJson(res, 201, { ...out, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }
    // "New assistant from this role": the next number, its own thread, its own rules and its own copy of the
    // role's charter. It starts no turn — the reader talks to it in its own tab, and the first message starts one.
    if (route === "/api/assistant/assistants" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.createAssistant({ roleId: body.roleId, name: body.name });
        return sendJson(res, 201, { ...out, assistant: assistant.state() });
      } catch (e) {
        const code = (e && e.code) === "assistant-full" ? 409 : (e && e.code) === "role-unknown" ? 404 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }

    // The panel watchdog's OWNER MAP: every run the board shows with the assistant that owns it, so the sweep can
    // label its lines before it announces them. A read: nothing is written. The announce below re-resolves the
    // owner anyway, so a caller's map can never decide where an alert goes.
    if (route === "/api/assistant/watchdog/owners" && req.method === "GET") {
      try {
        return sendJson(res, 200, { owners: assistant.watchdogOwners() });
      } catch (e) {
        return sendJson(res, 500, { error: String((e && e.message) || e) });
      }
    }

    // The panel watchdog's announce. The block is said on the run's OWNER's page: the owner is resolved HERE, from
    // the row's queue, the job's thread, the tree's recorded owner or the run's own stamp - never from the caller's
    // word - and the line is re-labelled with that answer. Assistant #1's page keeps the block only for an unknown
    // owner, a switched-off owner, or an owner that escalates.
    if (route === "/api/assistant/watchdog" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = await assistant.announceWatchdog(body && body.alerts);
        return sendJson(res, 202, { ...out, assistant: assistant.state() });
      } catch (e) {
        // A busy owner page is the tool's retry signal: nothing is consumed, and the next pass says it again.
        return sendJson(res, 409, { error: String((e && e.message) || e) });
      }
    }

    // THE IDLE QUEUE'S TWO DOORS (lib/idle-queue.js; queue row 1787). The watchdog runs outside a turn and cannot
    // start one itself, so its decision comes back here: a directive through the Director's own send door, and one
    // aggregate card for the rows parked on a person or a permission. Both refuse by name rather than half-acting -
    // a 409 on a live turn is the one-worker rule holding at the door, and `card-empty` is a card with nothing to
    // offer.
    if (route === "/api/assistant/directive" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = await assistant.sendIdleDirective(body && body.assistantId, body || {});
        return sendJson(res, 202, { ...out, assistant: assistant.state() });
      } catch (e) {
        const code = e && e.code;
        const status = code === "assistant-unknown" ? 404 : code === "assistant-live" || code === "directive-sent" ? 409 : 400;
        return sendJson(res, status, { error: String((e && e.message) || e), code: code || null });
      }
    }
    if (route === "/api/assistant/parked-card" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = assistant.fileParkedCard(body && body.card);
        return sendJson(res, out.changed ? 201 : 200, out);
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e), code: e?.code || null });
      }
    }

    // A message from the reader, or - through the one `from` field - a message another seat sends. The board digest
    // and the scratchpad are attached to the run's input by the module, so the card shows the sentence that was
    // typed. A say with no `from` is the reader's and stamps nothing (the chip stays bare), exactly as before; a
    // say with `from` must name a seat the store holds, or it is a 400 and NO turn is started - never a silent
    // stamp as the reader. The origin is the shape lib/assistant/apply.js already writes for a MESSAGE line, so one
    // seat reads the same however it arrived.
    if (route === "/api/assistant/say" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const text = String(body.text || "").trim();
      if (!text) return sendJson(res, 400, { error: "text is required" });
      const from = String(body.from || "").trim();
      let origin = null;
      if (from) {
        // `assistantRef` is the store's own resolver and NEVER falls back to #1: an id, `#2`, `2` or a seat's name
        // resolves, and anything else is null. A typo must be refused, not filed as the reader's turn.
        const sender = assistant.assistantRef(from);
        if (!sender) {
          return sendJson(res, 400, { error: `no assistant answers to "${from}": the sending seat must be one the panel holds` });
        }
        origin = {
          kind: "assistant-message",
          from: sender.id,
          name: sender.name || sender.id,
          id: sender.id,
          thread: sender.threadId || null,
        };
      }
      try {
        const job = await assistant.say(text, { assistantId: body.assistantId, origin });
        // THE READER SPOKE: the queue sweep's cadence goes back to its floor, and NOTHING runs behind this answer
        // (reader correction, row 1110). The message is a reset, not a trigger - no wake is queued and no second
        // turn is started; the next sweep is the ordinary cadence look, one floor window away. A message another
        // seat sent is not the reader speaking, so it leaves the cadence alone.
        const sweep = from ? null : assistant.readerSpoke(body.assistantId);
        return sendJson(res, 202, { job, sweep, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 409, { error: String((e && e.message) || e) });
      }
    }

    if (route === "/api/assistant/settings" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      // Which assistant these knobs belong to. No `assistantId` means Assistant #1 — the route, the file and the
      // answer the page's own Settings pane has always posted to, unchanged; any other id is that assistant's own
      // profile file, beside its charter.
      const { assistantId, id, name, ...patch } = body || {};
      try {
        // A rename rides the SAME route the pane already posts its knobs to: the name belongs to the assistant's
        // RECORD (the store create/pick-role own), not to its settings profile, and writing it here is what keeps one
        // assistant settings tab from needing a second endpoint. It is checked FIRST, so a refused name leaves every
        // knob in the body unwritten.
        const renamed = name === undefined ? null : assistant.renameAssistant(assistantId || id || undefined, name);
        // A rename-only POST must not rewrite (or, on a profile with an absent key, freeze) the knobs beside it.
        const settings = Object.keys(patch).length
          ? assistant.setSettingsFor(assistantId || id || undefined, patch)
          : assistant.settingsFor(assistantId || id || undefined);
        return sendJson(res, 200, { settings, renamed, assistant: assistant.state() });
      } catch (e) {
        const code =
          (e && e.code) === "assistant-unknown" ? 404 : (e && e.code) === "profile-write-failed" ? 500 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }

    // The header's aggressive-mode toggle. One route for one button: `on` is the requested state and the answer
    // says whether anything changed — pressing it twice, or switching off a mode that was never on, comes back
    // changed:false with a reason instead of silently pretending it did something. The whole assistant state
    // rides with the answer so the float repaints from one response.
    if (route === "/api/assistant/aggressive" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const wanted = body.on === undefined ? !assistant.aggressive.on : Boolean(body.on);
      const out = assistant.setAggressive(wanted);
      return sendJson(res, 200, { ...out, settings: assistant.settings, assistant: assistant.state() });
    }

    // Dismiss an alert, or hand it to the assistant (one digest, rate limited). Nothing here answers an
    // approval: that stays on the agent's own card, where the gateway validates the choice.
    if (route === "/api/assistant/alert" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const alert = assistant.alertAction(String(body.id || ""), String(body.action || ""));
        return sendJson(res, 200, { alert, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }

    // The reader pressing Send on a draft: the one path that posts into a worker's thread by hand.
    if (route === "/api/assistant/answer" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const job = await assistant.answerThread(String(body.thread || ""), body.text, {
          source: "reader",
          alertId: body.alertId ? String(body.alertId) : null,
        });
        return sendJson(res, 202, { job, assistant: assistant.state() });
      } catch (e) {
        // 409 for a worker that is already turning: the request was well-formed and understood, and the answer is
        // "not now" (the code a steer that missed the last tool boundary already gets). 400 for everything else.
        return sendJson(res, (e && e.code) === "thread_busy" ? 409 : 400, { error: String((e && e.message) || e) });
      }
    }

    // The Element room's read. One pass of the channel is already on its own clock, so this is a pure read: what
    // is open, what the panel sent (its CURRENT text, outcome included), and every send that failed. The Gateway
    // tab's block polls this, and it is the only surface that shows a swallowed-looking failure.
    if (route === "/api/assistant/element" && req.method === "GET") {
      return sendJson(res, 200, element.state());
    }
    // Re-send the record whose send failed. The SAME record — a press here can never become a second copy in
    // the room, which is what a "resend everything" button would do.
    if (route === "/api/assistant/element/retry" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const out = await element.retry(body && body.id ? String(body.id) : null);
        return sendJson(res, 200, out);
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }

    // Answer a question the run is parked on (the `clarify` tool). Not a reply: it settles the prompt the
    // gateway is holding, so the turn resumes where it stopped.
    if (route === "/api/assistant/answer-question" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const result = await assistant.answerParked(String(body.id || ""), body.answer);
        broadcastJobs();
        return sendJson(res, 200, { result, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }

    // Create a worktree (or use a directory that already exists) and start a worker. `{id}` confirms a spawn
    // card the assistant proposed; the spec form is the same act without a card. Both go through the one
    // spawner, so neither can skip the gateway probe or the unborn-HEAD refusal. A spec may name the parent the
    // tree is cut from (`from: "<ref>"`, the `SPAWN FROM <ref> <project>` line's own field): the spawner resolves
    // it in the project's repo and refuses one that is not a ref there, and `makeWorktree` records it as the cut
    // parent with the commit it resolved to.
    if (route === "/api/assistant/spawn" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const spec = body.id ? assistant.pendingSpawn(String(body.id)) : body;
        if (!spec) throw new Error(`no pending spawn with id ${body.id}`);
        const job = await assistant.startSpawn(spec, { alertId: body.id ? String(body.id) : null });
        broadcastJobs();
        return sendJson(res, 202, { job, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }

    if (route === "/api/assistant/watch" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const watch = assistant.addWatch(body, "reader");
        return sendJson(res, 201, { watch, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (route === "/api/assistant/watch/remove" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      return sendJson(res, 200, { watches: assistant.removeWatch(String(body.id || "")), assistant: assistant.state() });
    }

    if (route === "/api/assistant/rule" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const rules = assistant.addRuleFor(body.assistantId, body.text);
        return sendJson(res, 201, { rules, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }
    if (route === "/api/assistant/rule/remove" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      return sendJson(res, 200, { rules: assistant.removeRuleFor(body.assistantId, String(body.id || "")), assistant: assistant.state() });
    }

    // Consolidation: the reader's grant on one assistant, and the pass it allows. Two routes, because the two are
    // two different decisions: `grant` is the reader saying "this assistant may tidy its own list", and
    // `consolidate` is one plan being validated, snapshotted and applied. The grant is the only door onto a write,
    // so a plan posted without it answers 403 with the module's own sentence rather than 400.
    if (route === "/api/assistant/consolidate/grant" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const grant = assistant.setConsolidationGrant(body.assistantId, body.granted === true);
        return sendJson(res, 200, { grant, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e), code: e?.code || null });
      }
    }
    if (route === "/api/assistant/consolidate" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const consolidation = assistant.consolidateRulesFor(body.assistantId, { plan: body.plan, dryRun: body.dryRun === true });
        return sendJson(res, 200, { consolidation, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, e?.code === "consolidate-not-granted" ? 403 : 400, { error: String((e && e.message) || e), code: e?.code || null });
      }
    }

    // The scratchpad of ONE assistant. GET carries the text (the polled state carries Assistant #1's string only -
    // an extra assistant's pad is a file, and the Pad tab reads it when the reader opens the tab); POST is the
    // reader's save. `assistantId` says whose pad: a save in #2's pane writes #2's notes.md and nothing else, an id
    // the roster does not hold is refused by name, and an id-less save is refused too once there is more than one
    // assistant to choose between (row 1209). A panel holding only #1 keeps the old default.
    if (route === "/api/assistant/notes" && req.method === "GET") {
      const q = new URL(req.url, "http://127.0.0.1").searchParams;
      try {
        return sendJson(res, 200, { ...assistant.notesPayloadFor(q.get("assistantId") || undefined), assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, 404, { error: String((e && e.message) || e) });
      }
    }
    if (route === "/api/assistant/notes" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const notes = assistant.setNotesFor(body.assistantId, body.text);
        return sendJson(res, 200, { ...notes, assistant: assistant.state() });
      } catch (e) {
        // 413 over either cap, the same refusal the charter raises: too big is not the same as broken, and the Pad
        // tab says which. The pad's whole-file cap is `notes-too-long` and one note's own cap is `note-too-long`
        // (lib/assistant/notes-file.js `notesRuleFor`, the ONE length rule), and both carry the cap and the size it
        // saw. An id the roster does not hold is a 404 naming it, and an id-less save with more than one assistant is
        // a 400 naming the assistants: the same two answers the charter route gives (row 1209).
        const code =
          (e && e.code) === "notes-too-long" || (e && e.code) === "note-too-long" ? 413 : (e && e.code) === "assistant-unknown" ? 404 : 400;
        return sendJson(res, code, { error: String((e && e.message) || e) });
      }
    }

    // One sentry pass on demand. Used by the page after a change that should be judged at once, and by
    // the verification probes instead of waiting for the clock.
    if (route === "/api/assistant/check" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      assistant.tick();
      return sendJson(res, 200, { assistant: assistant.state() });
    }

    // The reader's lock, toggled from the row's emoji (lib/locks.js). `scope` says which lock the press is about —
    // "tree" for this worktree, "branch" for the branch it is on and every worktree cut from that branch later — and
    // `locked` omitted means flip. The answer carries the checked state so the button can paint what the server now
    // holds rather than what the page hoped; every open board repaints from the snapshot the write broadcasts.
    if (route === "/api/worktree/lock" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const projectName = String(body.project || "").trim();
      const project = scheduler.getProjects().find((p) => p.name === projectName);
      if (!project) return sendJson(res, 404, { error: `unknown project: ${projectName}` });
      const scope = String(body.scope || "tree").toLowerCase() === "branch" ? "branch" : "tree";
      // The row is the authority for both halves: its path is the key git and the store use, and its branch is what a
      // branch lock is about. A path the caller names that is not this project's row is refused rather than locked,
      // so a typo cannot protect a directory nobody is looking at.
      const asked = body.path ? normPathKey(body.path) : null;
      const row = asked ? scheduler.store.rowsFor(projectName).find((r) => normPathKey(r.path) === asked) : null;
      if (asked && !row) return sendJson(res, 404, { error: `not a worktree row of ${projectName}: ${body.path}` });
      if (!asked && scope === "tree") return sendJson(res, 400, { error: "a worktree path is required to lock a worktree" });
      const branch = scope === "branch" ? String(body.branch || row?.branch || "").trim() : row?.branch || null;
      if (scope === "branch" && !branch) return sendJson(res, 400, { error: "this row has no branch to lock" });
      const out = locks.toggle({
        project: projectName,
        path: row?.path || String(body.path || ""),
        branch,
        scope,
        locked: body.locked === undefined ? null : Boolean(body.locked),
      });
      if (!out.ok) return sendJson(res, 400, { error: out.error || "the lock could not be changed" });
      const lock = locks.check({ project: projectName, path: row?.path || String(body.path || ""), branch: row?.branch || branch });
      const what = scope === "branch" ? `branch ${branch}` : `worktree ${row?.name || path.basename(String(row?.path || body.path || ""))}`;
      log(`lock ${out.locked ? "set" : "cleared"} on ${what} in ${projectName}${out.locked ? " — deletes are refused until it is removed" : ""}`);
      broadcastSnapshot();
      return sendJson(res, 200, {
        ok: true,
        scope,
        locked: Boolean(out.locked),
        lock,
        say: out.locked ? `🔒 ${what} is locked — nothing may delete it until you unlock it` : `🔓 ${what} is unlocked`,
      });
    }

    // Who owns a worktree: the assistant whose NAME the optional chart column draws ("Assistant #1"), whose role
    // label rides in that cell's tooltip and whose bullet list reads "Controlled by: Assistant #1 — Manager". Same
    // shape as the two settings routes above — the reader names a row and one value,
    // and the answer carries the stored result back — because this is the same kind of fact: the panel's own,
    // per-tree, persisted beside the lock (lib/locks.js) and DISPLAY ONLY. Nothing in fired()/wake()/noteSettle
    // reads it in this PR.
    //
    // THE READER'S OWN PRESS IS THE ONLY CALLER, and that is a rule about this route rather than a convention:
    // the owner is what will decide who wakes on this tree in the routing PR, so an agent must never be able to
    // reassign the tree it is working in. A loopback panel has no user accounts, so the gate is the page's own
    // request shape — `pageCaller` below. A browser attaches `Origin` to every same-origin POST and a page script
    // cannot set it (it is a forbidden header name), while a run's own `curl`/`fetch` from a shell sends none. A
    // request without a same-origin Origin is refused with a sentence and the store does not move. Nothing in the
    // assistant's action grammar (lib/assistant/actions.js) can write this either: "make Assistant #2 own that
    // worktree" is not a line an assistant can end its turn with, so a run has no route here at all.
    //
    // The default owner is Assistant #1 and absence is how that is represented, so setting #1 CLEARS the entry
    // rather than writing a record that means what the absent key already means. The id must name a real assistant:
    // a typo would otherwise store an owner the row could not name, and the next read would quietly show Assistant #1
    // with no trace of the mistake.
    if (route === "/api/worktree/assistant" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      if (!pageCaller(req)) {
        return sendJson(res, 403, {
          error:
            "the worktree's owner is the reader's to set: this write is made from the board page, and a request with no same-origin Origin is refused",
        });
      }
      const body = await readBody(req).catch(() => ({}));
      const projectName = String(body.project || "").trim();
      const project = scheduler.getProjects().find((p) => p.name === projectName);
      if (!project) return sendJson(res, 404, { error: `unknown project: ${projectName}` });
      const asked = body.path ? normPathKey(body.path) : null;
      const row = asked ? scheduler.store.rowsFor(projectName).find((r) => normPathKey(r.path) === asked) : null;
      if (!row) return sendJson(res, 404, { error: `not a worktree row of ${projectName}: ${body.path || "(none)"}` });
      const id = String(body.assistant ?? body.assistantId ?? "").trim();
      if (!id) return sendJson(res, 400, { error: "an assistant id is required — one of the ids /api/assistant lists" });
      const rec = assistant.assistants.find((a) => a.id === id);
      if (!rec) return sendJson(res, 404, { error: `no such assistant: ${id}` });
      const out = locks.setOwner({ project: projectName, path: row.path, branch: row.branch }, id === DEFAULT_OWNER ? null : id);
      if (!out || !out.ok) return sendJson(res, 400, { error: "the owner could not be changed" });
      const fields = ownerFields(rec);
      const what = row.name || path.basename(String(row.path || ""));
      log(`owner ${projectName}: ${what} -> ${fields.name} (${fields.label || "no role label"}, ${rec.id})`);
      broadcastSnapshot();
      return sendJson(res, 200, {
        ok: true,
        assistant: fields,
        // The SAME shape the snapshot carries, fallback sentence included, so a caller that paints the answer and a
        // board that paints the next snapshot cannot disagree about the row.
        row: { ...row, assistant: assistantForRow(projectName, row) },
      });
    }

    // Handing a WORKTREE from one assistant to another. The same store as the row's owner control, with the two
    // things a hand-over needs and a plain set does not: it names the owner it is taking the tree FROM (so a stale
    // press cannot move a tree that has already changed hands), and it answers with both ends and the routing that
    // follows the flip — the wake a run in that tree now raises, and the row's own new owner cell.
    //
    // The reader's press is the only caller, for the reason the row's control gives: an agent must never be able to
    // reassign the tree it is working in. `from` is how a reader's board that has gone stale is told so instead of
    // overwriting somebody else's answer; omitting it is the deliberate "whatever it is now" move.
    if (route === "/api/worktree/transfer" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      if (!pageCaller(req)) {
        return sendJson(res, 403, {
          error:
            "a worktree changes hands only from the board page: this write is the reader's, and a request with no same-origin Origin is refused",
        });
      }
      const body = await readBody(req).catch(() => ({}));
      const projectName = String(body.project || "").trim();
      const project = scheduler.getProjects().find((p) => p.name === projectName);
      if (!project) return sendJson(res, 404, { error: `unknown project: ${projectName}` });
      const asked = body.path ? normPathKey(body.path) : null;
      const row = asked ? scheduler.store.rowsFor(projectName).find((r) => normPathKey(r.path) === asked) : null;
      if (!row) return sendJson(res, 404, { error: `not a worktree row of ${projectName}: ${body.path || "(none)"}` });
      const to = String(body.to ?? body.assistant ?? body.assistantId ?? "").trim();
      if (!to) return sendJson(res, 400, { error: "an assistant id is required in `to` — one of the ids /api/assistant lists" });
      const rec = assistant.assistants.find((a) => a.id === to);
      if (!rec) return sendJson(res, 404, { error: `no such assistant: ${to}` });
      const before = assistantForRow(projectName, row);
      const from = String(body.from ?? "").trim();
      // The stale press is refused rather than obeyed: the answer carries whose tree it actually is.
      if (from && from !== before.id) {
        return sendJson(res, 409, {
          error: `${row.name || path.basename(String(row.path || ""))} is ${before.name}'s, not ${from}'s — nothing was changed`,
          from: before.id,
          to: rec.id,
          owner: before,
        });
      }
      const what = row.name || path.basename(String(row.path || ""));
      if (before.id === rec.id) {
        // Already theirs. A second press is an answer, not an error, and the routing it describes is the same one.
        return sendJson(res, 200, {
          ok: true,
          changed: false,
          from: before.id,
          to: rec.id,
          owner: ownerFields(rec),
          row: { ...row, assistant: assistantForRow(projectName, row) },
        });
      }
      // The id is written EXACTLY as asked, Assistant #1 included. The row's own control keeps "absence is #1" (it is
      // a preference, and the default needs no record); a hand-over is the routing DECISION, and a decision that hands
      // a tree back must be able to say so — left absent, the next run started in the tree by the assistant that had it
      // would still carry its stamp and route to it, and the hand-back would be invisible to every wake.
      const out = locks.setOwner({ project: projectName, path: row.path, branch: row.branch }, rec.id);
      if (!out || !out.ok) return sendJson(res, 400, { error: "the owner could not be changed" });
      const fields = ownerFields(rec);
      log(`handover ${projectName}: ${what} ${before.name} (${before.id}) -> ${fields.name} (${rec.id})`);
      // A settings-like write: every open board redraws the row's owner cell and its bullet list from this snapshot.
      broadcastSnapshot();
      return sendJson(res, 200, {
        ok: true,
        changed: true,
        from: before.id,
        fromOwner: before,
        to: rec.id,
        owner: fields,
        // What the flip means for the work already in that tree: the runs it holds are this assistant's now, so the
        // next settle raises a wake on ITS thread and its settings judge them. Said here so a caller does not have to
        // know `assistantIdForJob`'s order to know what it just did.
        wake: { assistantId: rec.id, thread: rec.threadId },
        row: { ...row, assistant: assistantForRow(projectName, row) },
      });
    }

    // ---- the panel's own folders, acted on only when the reader asks -------------------------------------
    // Settings > Data shows the data and scratch directories with their sizes (both ride in /api/state as
    // `paths`). These two routes are the only things that touch them: one opens a folder, one empties the
    // scratch directory. Both are writes, so both are authorised.
    if (route === "/api/paths/open" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const which = String(body.which || "data").trim().toLowerCase();
      const target =
        which === "data"
          ? config.dataDir
          : which === "scratch"
            ? config.scratchDir
            : which === "cache"
              ? config.cacheDir
              : which === "logs"
                ? config.logsDir
                : null;
      if (!target) return sendJson(res, 400, { error: `unknown folder “${which}” — one of data, scratch, cache, logs` });
      // Created before it is opened: the button says "open the folder", and a folder that exists but is empty is
      // a better answer than "there is no such folder" on a panel that has simply not written anything yet.
      try {
        ensureDirs(config);
      } catch (e) {
        return sendJson(res, 500, { error: `could not create ${target}: ${String((e && e.message) || e)}` });
      }
      const { bin, args, error } = openerForFolder(target);
      if (error) return sendJson(res, 400, { error });
      try {
        // Detached, exactly like /api/open-url: explorer.exe reports an exit code before the window is up, so the
        // spawn is the only thing this route can honestly report on.
        const child = spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", (e) => log(`could not open ${target}: ${String((e && e.message) || e)}`));
        child.unref();
      } catch (e) {
        return sendJson(res, 500, { error: String((e && e.message) || e) });
      }
      return sendJson(res, 200, { ok: true, which, path: target, opened: bin });
    }

    // Empty the scratch directory. Three things REFUSE the whole clean, none of them a partial one: a folder the panel
    // did not make or one that holds its own state/checkout/projects (paths.js, `scratchProblem` and the marker file),
    // and a live run that is working in it or was told to write in it — on Windows the delete would half-fail under a
    // process holding the files, and the agent would be left with a tree that no longer adds up. The refusal names the
    // reason, and the reader fixes the setting, stops the run, or cleans it by hand.
    if (route === "/api/scratch/clean" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const out = await cleanScratch({
        scratchDir: config.scratchDir,
        jobs: jobs.list(),
        dataDir: config.dataDir,
        home: homedir(),
        // Everything a mistyped scratchDir could be an ancestor of: this checkout, the config's folder, the panel's own
        // state, its default working folder, the scan roots and every project the registry knows.
        keep: [
          HERE, CONFIG_DIR, config.stateDir, config.attachmentsDir, config.logsDir, config.defaultCwd,
          ...(Array.isArray(config.scanRoots) ? config.scanRoots : []),
          ...registry.projects.map((p) => p.path),
        ],
      });
      // The attempt may have emptied the folder or found the marker gone; either way the row that says whether Clean
      // scratch will work is drawn from the snapshot, and the snapshot would otherwise keep the answer from before
      // the press (and from before whatever removed the marker). Drop both texts so the next /api/state rebuilds.
      dropBoardText();
      if (!out.ok) {
        log(`scratch NOT cleaned: ${out.error}`);
        // The refusal is proof of a state the board draws: cleanScratch just read the folder and found no marker, so the
        // Settings row must be able to say "not made by the panel" from the next frame on. Without this the cached board
        // keeps answering scratchMarked true (measured: 30 reads over 3 s), contradicting the refusal's own paths.
        broadcastSnapshot();
        return sendJson(res, out.refused ? 409 : 500, { ...out, freed: "0 B", paths: pathsInfo() });
      }
      sizeOf(config.scratchDir, { fresh: true });
      const freed = humanBytes(out.freedBytes);
      log(
        `scratch cleaned: freed ${freed} (${out.removedFiles} file(s), ${out.removedDirs} folder(s)) from ${config.scratchDir}` +
          `${out.leftBehind ? ` — ${out.leftBehind} entr${out.leftBehind === 1 ? "y" : "ies"} could not be removed (still open)` : ""}`,
      );
      // Every open Settings tab repaints from this: the size in the row has to move with the press.
      broadcastSnapshot();
      return sendJson(res, 200, { ...out, freed, paths: pathsInfo() });
    }

    // On-demand cleanup audit for ONE project, straight from `hermes worktree list --json`:
    // linked trees, externally-registered trees (with locked/missing), and a keep/reap verdict
    // with a reason for every local branch. ~6s per repo, so it is never polled — the UI (or a
    // script) asks for one project when it wants the detail /api/state deliberately omits.
    if (route === "/api/cleanup" && req.method === "GET") {
      const name = url.searchParams.get("project");
      const target = registry.projects.find((p) => p.name === name) || null;
      if (!target) return sendJson(res, 404, { error: `unknown project: ${name || "(none)"}` });
      const t0 = Date.now();
      try {
        // The job store decides what is LIVE, whatever git says about the tree: a run's own cwd (and the tree the
        // panel cut for it) is handed to the audit so a working agent's tree can never be offered as deletable. It
        // is read here, per request, and never cached with the audit — a run that started a second ago counts.
        const liveCwds = jobs.runningJobs().map((j) => jobTreePath(j)).filter(Boolean);
        const audit = await auditRepo(target.path, { config, force: url.searchParams.get("fresh") === "1", liveCwds });
        return sendJson(res, 200, { project: target.name, path: target.path, tookMs: Date.now() - t0, ...audit });
      } catch (e) {
        return sendJson(res, 502, { project: target.name, path: target.path, tookMs: Date.now() - t0, error: String((e && e.message) || e) });
      }
    }

    // ---- where a project's branches and PRs live ---------------------------------------------------------------
    // The mapping is data (logs/hosts.json + hosts.seed.json), so the page needs to read it and the reader needs a way
    // to fill one in without hand-editing JSON. Three routes: the whole mapping, a PROPOSAL read off the project's
    // own remote (never written), and the confirm that writes it. The proposal is separate from the write on purpose:
    // nothing here guesses a host into the file, and a mapping the reader did not confirm is not a mapping.
    if (route === "/api/hosts" && req.method === "GET") {
      const doc = hosts.doc({ fresh: true });
      return sendJson(res, 200, {
        ...hosts.state(),
        warnings: doc.warnings,
        projects: Object.fromEntries(registry.projects.map((p) => [p.name, hosts.view(p)])),
      });
    }

    if (route === "/api/hosts/propose" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = registry.projects.find((p) => p.name === String(body.project || "").trim());
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      let remoteUrl = "";
      if (project.remote) {
        const r = await gitIn(project.path, ["remote", "get-url", project.remote], 15000);
        remoteUrl = r.ok ? String(r.out || "").trim() : "";
      }
      const proposal = proposeMapping(hosts.doc({ fresh: true }), project, remoteUrl);
      return sendJson(res, 200, { project: project.name, remote: project.remote || null, proposal, current: hosts.view(project) });
    }

    if (route === "/api/hosts/mapping" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = registry.projects.find((p) => p.name === String(body.project || "").trim());
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      const doc = hosts.doc({ fresh: true });
      const hostId = String(body.host || "").trim();
      if (!doc.hosts[hostId]) {
        return sendJson(res, 400, { error: `unknown host "${hostId}" — known hosts: ${Object.keys(doc.hosts).join(", ") || "(none)"}` });
      }
      // Coordinates arrive as an object, or as the one line a reader types: "owner/repo" for github, "PROJECTKEY/slug"
      // for a Bitbucket project. The second form is parsed here so the page does not have to know the kind.
      let coordinates = body.coordinates;
      if (typeof coordinates === "string") {
        const [first, second] = coordinates.split(/[\/,\s]+/).filter(Boolean);
        coordinates = doc.hosts[hostId].kind === "bitbucket-server" ? { projectKey: first, repoSlug: second } : { owner: first, repo: second };
      }
      try {
        hosts.save(project.name, { host: hostId, coordinates: coordinates || null });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
      const view = hosts.view(project);
      log(`hosts: ${project.name} mapped to ${hostId}${view.links?.repo ? ` (${view.links.repo})` : ""}`);
      // The rows carry their link as a scan result, so the board repaints on the next pass; this event lets the page
      // show the new chip at once, and a resync from the page refreshes the rows.
      broadcast({ type: "hosts", hosts: hosts.state() });
      return sendJson(res, 200, { ok: true, project: project.name, mapping: view, file: hostsFile.file || null });
    }

    // ---- the steward: every local branch of one project, classified --------------------------------------------
    // Stage 3 of this feature, and it ACTS ON NOTHING. GET answers the last plan file; POST re-reads the repo and
    // writes a fresh one (the .md the reader can open, the .json the page reads). The plan says what it would delete,
    // what it would roll and what it needs the reader to answer.
    if (route === "/api/steward" && req.method === "GET") {
      const name = String(url.searchParams.get("project") || "").trim();
      const plan = name ? readPlan(config.stewardDir, name) : null;
      if (!plan) return sendJson(res, 404, { error: `no plan yet for ${name || "(no project)"} — POST /api/steward to write one` });
      return sendJson(res, 200, { ...plan, parents: parents.state(name) });
    }

    if (route === "/api/steward" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const name = String(body.project || "").trim();
      const out = await stewardProject(name);
      if (out.error) return sendJson(res, out.status || 400, { error: out.error });
      const written = writePlan(config.stewardDir, out.plan);
      log(`steward: ${name} — ${out.plan.counts.total} branch(es): ${out.plan.counts.delete} to delete, ${out.plan.counts.roll} to roll, ${out.plan.counts.ask} need an answer → ${written.md}`);
      return sendJson(res, 200, { ...out.plan, file: written.md, text: written.text, parents: parents.state(name) });
    }

    // The only writer. A dry run is the default: `confirm: true` alone is not enough — the body must name the plan
    // the reader was looking at (`planAt`), and the entries are re-read from git before anything is touched.
    if (route === "/api/steward/apply" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const name = String(body.project || "").trim();
      const out = await stewardProject(name);
      if (out.error) return sendJson(res, out.status || 400, { error: out.error });
      const file = readPlan(config.stewardDir, name);
      const listing = await stewardWorktrees(out.project.path);
      const result = await applyPlan({
        plan: file,
        fresh: out.plan,
        expectedAt: body.planAt ? String(body.planAt) : null,
        repoDir: out.project.path,
        trees: listing.trees,
        dryRun: body.dryRun !== false && body.confirm !== true,
        confirm: body.confirm === true,
        prodBranch: config.steward.prodBranch,
        onLog: log,
      });
      if (!result.ok) return sendJson(res, 409, result);
      if (result.dryRun) log(`steward apply (dry run): ${name} — ${result.delete.length} would be deleted, ${result.roll.length} would be rolled`);
      else {
        log(`steward apply: ${name} — deleted ${result.deleted.length}, rolled ${result.rolled.length}, refused ${result.refused.length}`);
        broadcastSnapshot();
      }
      return sendJson(res, 200, result);
    }

    // ---- what a cut may be, and where it may start ----------------------------------------------------------
    // Read from lib/branch-kind.js so the page carries no second copy of the vocabulary: a cut makes a RESEARCH or
    // IMPLEMENTATION tree (turnover is the feature container, never a child), and it may start from the row's own
    // branch, from the feature's turnover branch, or - for a research tree - from main. `?project=` and `?parent=`
    // ask for those parent options, with the feature's turnover branch preselected when the project has one.
    if (route === "/api/branch-kinds" && req.method === "GET") {
      const q = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const name = String(q.get("project") || "").trim();
      const parent = String(q.get("parent") || "").trim();
      const key = turnoverKeyFrom(q.get("key"));
      const project = name ? (registry.projects || []).find((p) => p.name === name) || null : null;
      const listed = project ? turnoverBranchesOf(project) : [];
      // A project that files one branch per initiative answers ONLY a named key. The first entry is not a fallback: the
      // cut dialog used to preselect it for every cut, which is how every row's children ended up under one branch.
      // With one branch, or with a list no key was filed under, the single branch is still the answer.
      const keyed = listed.length > 1 && listed.some((entry) => entry.key);
      const feature = project ? turnoverBranchForKey(project, key) || (keyed ? "" : turnoverBranchOf(project)) : "";
      return sendJson(res, 200, {
        ok: true,
        kinds: CHILD_KINDS,
        choices: kindChoices(),
        project: project?.name || null,
        parent: parent || null,
        turnoverBranch: feature || null,
        key: key || null,
        // SAID, not guessed: this project has several keyed branches and the request named none of them.
        note: keyed && !key ? `${project.name} files one turnover branch per initiative - name the initiative as key=<id> to preselect its parent, or the cut starts where the parent you picked leads` : null,
        parents: parent ? cutParentChoices({ parent, mainBranch: project?.mainBranch || null, turnoverBranch: feature }) : [],
      });
    }

    // ---- cutting a child worktree off a row's own branch --------------------------------------------------------
    // The roll-up's other half, and the reason it exists: `rollUp` merges a child into the branch it was cut from,
    // inside THAT branch's worktree — so a parent which is a worktree branch has to exist. The only cut the panel
    // had (`jobs.makeWorktree`) starts from the project checkout's HEAD, i.e. it makes children of main, and main is
    // the one target a roll-up may never use. This cuts from the ROW's branch instead, and writes the cut down in
    // both books a parent is read from, so the child is `parentSource: "cut"` — the only source a roll may act on.
    //
    // One press, one tree: nothing is started in it, no branch is pushed, and the row's own work is not touched
    // (`git worktree add` writes a new index and a new branch, never the parent's files). A name is optional; the
    // panel derives one from the parent's branch and always keeps its own -<hex6> tag, which is every later
    // rename's identity.
    if (route === "/api/worktree/child" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = (registry.projects || []).find((p) => p.name === String(body.project || "").trim()) || null;
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      const row = store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(body.path)) || null;
      if (!row) return sendJson(res, 404, { error: `no row for ${body.path || "(no path)"} in ${project.name}` });
      // The project's own checkout is a row, but it is not a worktree and its branch is the landing branch a child
      // would have no roll-up to arrive at. The button is not drawn there either; this is the same answer for a
      // script.
      if (normPathKey(row.path) === normPathKey(project.path)) {
        return sendJson(res, 409, { error: `refused: ${project.path} is the project's own checkout, not a worktree — start that work from the New-agent card` });
      }
      if (!row.branch) return sendJson(res, 409, { error: `refused: ${row.path} is on a detached HEAD, so there is no branch to cut from` });
      // THE PARENT. The row's own branch by default. A body may name the feature's turnover branch or the project's
      // main parent instead - the two the dialog offers - but nothing else: a body cannot promote an arbitrary branch
      // to a cut parent. A research tree prefers the turnover branch; main stays the top-level alternative.
      //
      // RULE 1: THE ONLY PARENT A CHILD MAY HAVE IS A TURNOVER BRANCH. The set is the project's turnover branches plus
      // main, which is not a parent in its own right: an implementation named with a main parent cuts the feature's
      // container first and the child from IT (the auto-cut below), and a research tree is the one cut that may stand
      // beside main because it never merges. A row's own branch is therefore NOT in the set unless it is already a
      // turnover branch (it then arrives through the project's list), so a child's branch can no longer become the
      // parent of a second layer. lib/child-worktree.js refuses the same shape at the cut, with the same sentence.
      const askedParent = String(body.parent || "").trim() || row.branch;
      const allowedParents = new Set(
        [...turnoverBranchesOf(project).map((entry) => entry.branch), project.mainBranch || "", "main", "master", "trunk", "develop"]
          .map((name) => String(name || "").trim().toLowerCase())
          .filter(Boolean),
      );
      if (String(body.parent || "").trim() && !allowedParents.has(askedParent.toLowerCase())) {
        return sendJson(res, 409, {
          error:
            `refused: ${askedParent} is not a turnover branch, so it is not a parent a child may have - a child is cut ` +
            `from its feature's turnover branch only (YYYYMMDD_HHMM_<KEY>_<slug>), never from another child tree. Press ` +
            `+ on the feature's turnover tree, or ask for an implementation here and the container is cut first`,
          parent: row.branch,
          path: row.path,
        });
      }
      // THE KIND is decided before anything is cut, and it never blocks the cut: a stated CHILD kind wins, and the
      // brief (the name the reader typed, else the parent) decides research or implementation. A child of a turnover
      // branch is never turnover - that kind is the container itself (lib/branch-kind.js `planCut`).
      const brief = String(body.name || body.brief || row.branch || "");
      // THE KIND IS STATED ON THE PRESS, AND PLAN CUT ONLY VALIDATES IT (lib/branch-kind.js). A press with no kind is
      // refused by name with the three words; an implementation at the root is refused with its two remedies. The
      // child is never re-pointed at another branch: the feature container is a KIND turnover SPAWN, which is the tree
      // that lands, and the ＋ dialog cuts children of the branch the row is on.
      const plan = planCut({ project: project.name, parent: askedParent, mainBranch: project.mainBranch || null, kind: kindFromAnswer(body.kind), brief });
      if (plan.ok === false) {
        return sendJson(res, 409, { error: plan.refusal.message, remedy: plan.refusal.remedy, code: plan.refusal.code, parent: askedParent, path: row.path });
      }
      // A CHILD IS NEVER TURNOVER (lib/branch-kind.js `turnoverChildRefusal`). The ＋ press cuts a child of the branch
      // the row is on; turnover is the feature container's own kind, and `rememberParent` refuses to record it on a
      // child - so without this guard the cut stands with no kind while the answer claims one.
      if (plan.kind === "turnover") {
        const refusal = turnoverChildRefusal({ parent: askedParent });
        return sendJson(res, 409, { error: refusal.message, remedy: refusal.remedy, code: refusal.code, parent: askedParent, path: row.path });
      }
      // The whole press as ONE function: the answer's resume and the direct path run the same cuts and the same
      // records. It throws on the first refusal; the direct path turns that into a 409 and the parked one records it
      // on the answer.
      const cutAll = async () => {
        const parentBranch = askedParent;
        const container = null;
        const out = await cutChildWorktree({
          repoDir: project.path,
          parentBranch,
          mainBranch: project.mainBranch || null,
          name: body.name ? String(body.name).slice(0, 60) : "",
          // A research tree may stand beside main: it never merges, so it has no roll-up to arrive at. An
          // implementation asked for with main has already been re-pointed at its container above.
          allowMainParent: plan.kind === "research",
          // The cut's own log, so a half-cut tree's cleanup says what it took back (lib/child-worktree.js).
          onLog: log,
        });
        if (!out.ok) throw new Error(out.error);
        // The two records a parent is read from, and the naming ledger's one line. Nothing here may fail the cut: the
        // tree exists and git's answer is the truth; a book that cannot be read back is a child shown as a guess
        // rather than a child that was never made, which is the safe direction.
        try {
          parents.record({
            project: project.name,
            branch: out.branch,
            path: out.path,
            startRef: parentBranch,
            startSha: out.parentSha,
            by: `the reader (＋ a child of ${parentBranch} from its row)`,
          });
        } catch (e) {
          log(`child: ${out.branch} was cut but its parent record failed (${String((e && e.message) || e)})`);
        }
        try {
          // AWAITED: the kind is part of the record this file IS, and the answer below is what the page draws the new
          // row from. saveParents returns its write for exactly this caller (lib/jobs.js); a cut that answered first
          // was a row whose R or I could be missing for one frame, and a push decided against a record not yet written.
          //
          // THE SAME SHAPE the assistant's SPAWN path writes (lib/jobs.js `makeWorktree`), through the SAME writer: the
          // kind in force, which half of it the READER stated (`plan.stated`), whether it is local only, and who asked.
          // Two writers of one book is how the panel and the checkout come to disagree.
          await jobs.rememberParent(out.path, out.branch, parentBranch, {
            kind: plan.kind,
            statedKind: plan.stated ? plan.kind : null,
            inferredKind: plan.stated ? null : plan.kind,
            localOnly: Boolean(plan.localOnly),
            by: `the reader (＋ a child of ${parentBranch} from its row)`,
            lifted: plan.localOnly && body.landing === true,
          });
        } catch {
          /* the landing paragraph falls back to git's upstream for this tree; nothing about the cut depends on it */
        }
        // The rung. §3 is unconditional — every tree is `local` at cut time, whichever cut path made it — so the second
        // cut path writes the same record `makeWorktree` writes, through the same writer, at the same moment the landing
        // parent goes down. It cannot fail a cut that has already happened, and it must not claim one either.
        let pipeline = null;
        try {
          pipeline = jobs.recordCutPipeline(out.path);
        } catch (e) {
          log(`child: ${out.branch} was cut but its pipeline record failed (${String((e && e.message) || e)})`);
        }
        if (!pipeline) log(`child: ${out.branch} was cut but its pipeline record was refused — the tree has no rung, and this answer does not claim one`);
        try {
          treeNames.settle(treeKey({ project: project.name, path: out.path, branch: out.branch }), {
            name: out.name,
            dir: out.path,
            branch: out.branch,
            tag: out.tag,
            by: `the reader (＋ a child of ${parentBranch})`,
            how: `cut from ${parentBranch} by the row's ＋ — this name is the one it was created with`,
            at: new Date().toISOString(),
          });
        } catch {
          /* the ledger is a guard: an unrecorded name is one a later run's title may replace, never a failed cut */
        }
        // Boarded now rather than on the next discovery pass (slowSeconds is minutes away), so the child is a row the
        // reader can press straight away. Same door a spawn's tree comes through.
        await scheduler.adoptWorktree(project.name, out.path).catch(() => false);
        log(`child: cut ${out.branch} from ${parentBranch} at ${out.path} (${project.name}, ${plan.kind})`);
        broadcastSnapshot();
        return { out, parentBranch, container, kind: plan.kind, localOnly: Boolean(plan.localOnly && body.landing !== true), pipeline };
      };
      let done;
      try {
        done = await cutAll();
      } catch (e) {
        return sendJson(res, 409, { error: String((e && e.message) || e), parent: askedParent, path: row.path });
      }
      const { out, parentBranch, container, pipeline } = done;
      return sendJson(res, 200, {
        ...out,
        pipeline,
        project: project.name,
        parent: parentBranch,
        kind: done.kind,
        localOnly: done.localOnly,
        container,
        row: store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(out.path)) || null,
      });
    }

    // ---- starting a turnover container: the chart's row for a branch with no worktree --------------------------
    // A turnover branch is a CONTAINER: children are cut from it, and their work rolls back into it. The chart draws
    // every turnover branch the project names as a row of its own; a branch nothing stands on is that row with no
    // worktree under it, and this is its one press. `jobs.cutTurnoverTreeFor` is the same cut the panel's own
    // auto-container uses: it REUSES the worktree that already holds the branch (or the checkout, when it stands
    // there), puts a tree on a local branch that has none, records the container as turnover with the parent it was
    // cut from, and adopts the row. Nothing is pushed, nothing is landed and no pull request is opened - reconciliation
    // is local by definition, and the branch's own landing stays the project's decision.
    if (route === "/api/worktree/turnover-start" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = (registry.projects || []).find((p) => p.name === String(body.project || "").trim()) || null;
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      const branch = String(body.branch || "").trim();
      if (!branch) return sendJson(res, 400, { error: "branch is required: the turnover branch to put a worktree on" });
      const named = turnoverBranchesOf(project).find((e) => String(e.branch || "").toLowerCase() === branch.toLowerCase()) || null;
      if (!named) {
        return sendJson(res, 409, {
          error: `refused: ${branch} is not a turnover branch ${project.name} names - the container row is drawn only for one of those`,
          branch,
        });
      }
      const made = await jobs.cutTurnoverTreeFor({
        repoDir: project.path,
        project: project.name,
        branch: named.branch,
        base: project.mainBranch || "main",
        mainBranch: project.mainBranch || null,
        key: String(body.key || named.key || "").trim(),
      });
      if (!made.ok) {
        // A CUT THAT DIED AT ITS CEILING IS NOT A REFUSAL (queue row 1468). Nothing was denied: the box stopped
        // scheduling, the checkout gave up inside its stated share of the cut's budget (90 s for a full clone, 160 s
        // for a partial one - queue row 1786), and the sentence already names
        // the phase, the number and what was cleaned up. It answers 500 with that sentence unadorned; a policy refusal
        // (a campaign another project owns, a landed container) keeps the 409 and the `refused:` prefix it always had.
        if (made.phase) {
          log(`turnover: ${project.name} ${branch} died in the ${made.phase} - ${made.error}`);
          return sendJson(res, 500, { ok: false, failed: true, phase: made.phase, error: made.error, cleanup: made.cleanup || null, branch });
        }
        return sendJson(res, 409, { ok: false, error: `refused: ${made.error || "the container could not be started"}`, branch });
      }
      if (!made.checkout && made.path) await scheduler.adoptWorktree(project.name, made.path).catch(() => false);
      log(
        `turnover: ${project.name} started ${made.branch}${made.checkout ? " (the checkout stands on it)" : ` at ${made.path}${made.reused ? " (reused)" : ""}`} - local only, nothing pushed`,
      );
      broadcastSnapshot();
      return sendJson(res, 200, {
        ok: true,
        project: project.name,
        branch: made.branch,
        path: made.path,
        reused: made.reused === true,
        checkout: made.checkout === true,
        pushed: false,
        landed: false,
        pr: null,
        note: "a worktree now stands on the container: its children roll into it, and the row is reconciled like any other worktree. Nothing was pushed, landed or opened as a pull request.",
        row: made.path ? store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(made.path)) || null : null,
      });
    }

    // ---- READING what a cut recorded about a tree ----------------------------------------------------------------
    // The read-only half of the book. `kind-lift` answered the only question the page could ask, and it WRITES: using
    // it to find out what a record says would lift a local-only tree as a side effect. This route answers the record
    // itself - the kind in force, which half was stated, who asked for the cut, the parent, and the `kindReason` a
    // backfilled record carries when it deliberately has no kind (lib/branch-kind-backfill.js). Nothing is written and
    // no branch moves. 404 is "nothing was written here", the same absence `kind-lift` reports.
    if (route === "/api/worktree/kind" && req.method === "GET") {
      const q = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const path = String(q.get("path") || "").trim();
      const branch = String(q.get("branch") || "").trim();
      if (!path) return sendJson(res, 400, { error: "a kind read names the tree it is about (path)" });
      const rec = jobs.treeKindFor({ tree: path, branch });
      if (!rec) return sendJson(res, 404, { error: `no branch-parents record for ${cleanPath(path)} - nothing was written here` });
      return sendJson(res, 200, {
        ok: true,
        record: rec,
        branchKind: rec.kind || null,
        branchKindLabel: rec.kind ? KIND_LABELS[rec.kind] || rec.kind : null,
        branchKindStated: rec.statedKind || null,
        branchKindInferred: rec.inferredKind || null,
        // Why there is no kind, when a step wrote a record without one. Null on a record that states a kind.
        branchKindReason: rec.kindReason || null,
        branchKindParent: rec.parent || null,
        branchKindLifted: rec.lifted === true,
        branchKindPreLiftedBy: rec.lifted === true && rec.preLiftedBy ? String(rec.preLiftedBy) : null,
        branchKindBy: rec.by || null,
        kinds: BRANCH_KINDS,
      });
    }

    // ---- lifting a local-only kind ------------------------------------------------------------------------------
    // A research tree is local only by the kind its cut recorded. The reader can LIFT it, and that answer is written
    // on the same record (lib/jobs.js `liftKind`) so a restart keeps it: the one thing that lets its push meet the
    // ordinary controls. Nothing is pushed here and no branch moves - it only changes what a later push meets.
    if (route === "/api/worktree/kind-lift" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const path = String(body.path || "").trim();
      const branch = String(body.branch || "").trim();
      if (!path) return sendJson(res, 400, { error: "a lift names the tree it is about (path)" });
      const rec = await jobs.liftKind({ tree: path, branch });
      if (!rec) return sendJson(res, 404, { error: `no branch-parents record for ${cleanPath(path)} - nothing to lift` });
      log(`kind: ${cleanPath(path)} is lifted (kind ${rec.kind}) - its push now meets the ordinary controls`);
      // The record is on every surface that reads it now: the push rule (which reads the book), the row that pressed
      // the lift, and every other open tab. Broadcast so a second tab's row turns from R or I to the upgraded T without a
      // reload - the same full frame a write of any other per-row fact sends.
      broadcastSnapshot();
      return sendJson(res, 200, {
        ok: true,
        record: rec,
        // The answer names the fact the row draws, so the page that pressed it does not have to read `record`'s shape.
        branchKind: rec.kind || null,
        branchKindLifted: rec.lifted === true,
        branchKindPreLiftedBy: rec.lifted === true && rec.preLiftedBy ? String(rec.preLiftedBy) : null,
        branchKindParent: rec.parent || null,
        kinds: BRANCH_KINDS,
        choices: kindChoices(),
      });
    }

    // ---- rolling one child into its parent ---------------------------------------------------------------------
    // The UNMERGED chip's first outcome. The merge happens inside the PARENT's own worktree, serialised per parent
    // branch (lib/locks.js), and is refused outright when the parent is master/main, when the parent is a guess rather
    // than a recorded cut, or when the parent branch is the project's production branch (that is a worker's or a TO's
    // job, never a merge run from here).
    if (route === "/api/worktree/rollup" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = (registry.projects || []).find((p) => p.name === String(body.project || "").trim()) || null;
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      const row = store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(body.path)) || null;
      if (!row) return sendJson(res, 404, { error: `no row for ${body.path || "(no path)"} in ${project.name}` });
      const rec = parents.get(project.name, row.branch) || null;
      const parentBranch = String(body.parent || rec?.parent || "").trim();
      // One gate, shared with lib/steward.js, so the chip and the steward cannot disagree about what may be written.
      // The parent named by the request must be the parent on record: a body cannot promote a row to a rollable one.
      if (parentBranch && rec && rec.parent && parentBranch !== rec.parent) {
        return sendJson(res, 409, { error: `refused: ${parentBranch} is not ${row.branch || "this branch"}'s recorded parent (${rec.parent})` });
      }
      const listing = await stewardWorktrees(project.path);
      const parentWorktree = parentWorktreeOf(listing.trees, parentBranch);
      const gate = rollGate({ parentBranch, parentSource: rec?.parentSource || "unknown", mainBranch: project.mainBranch, prodBranch: config.steward.prodBranch, parentWorktree });
      if (!gate.ok) return sendJson(res, 409, gate);
      if (body.confirm !== true) {
        return sendJson(res, 428, { error: `nothing was rolled: confirming starts a merge into ${parentBranch} in its own worktree`, parent: parentBranch, branch: row.branch, preview: true });
      }
      const out = await rollUp({
        repoDir: project.path,
        parentBranch,
        parentWorktree,
        childBranch: row.branch,
        mainBranch: project.mainBranch,
        prodBranch: config.steward.prodBranch,
        parentSource: rec?.parentSource || "unknown",
        dryRun: body.dryRun === true,
      });
      if (!out.ok) return sendJson(res, 409, out);
      log(`rollup: ${row.branch} → ${parentBranch} in ${project.name} (${out.method}${out.sha ? ` ${out.sha}` : ""})`);
      broadcastSnapshot();
      return sendJson(res, 200, out);
    }

    // ---- rebasing one child onto the newest commit of the branch it was cut from ----------------------------------
    // The UNMERGED chip's rebase outcome, and the ONE action in that chooser that is not an agent: `git rebase` is a
    // single deterministic command whose outcome git reports itself, so the panel runs it here — no run, no gateway,
    // no bill. It writes exactly one branch: the one checked out in this worktree. The parent, the base branch and the
    // remote are untouched, so this route never reaches the remote-write box. `lib/rebase.js` picks the target by
    // proof (the commits a replay would move must belong to this branch alone) and aborts a conflicted replay back to
    // the state it started from. `{dryRun: true}` answers with the plan and writes nothing.
    if (route === "/api/worktree/rebase" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.path || "").trim();
      if (!asked) return sendJson(res, 400, { error: "path is required" });
      // Forward slashes, the spelling every row on the board already carries: `store.rowKey` is the raw string, so a
      // backslashed path here would name a DIFFERENT row — and `scanOne`'s "must stay deleted" guard would then
      // return the row it just read without storing it, leaving the board on the pre-rebase tip. The rename route
      // spells its path the same way, for the same reason.
      const worktree = path.resolve(asked).replace(/\\/g, "/");
      const info = await stat(worktree).catch(() => null);
      if (!info || !info.isDirectory()) return sendJson(res, 404, { error: `no such directory: ${worktree}` });
      // The same resolution every worktree route does: the row's project is the hint and git's worktree list is the
      // proof the hint is real. A tree can live anywhere, so a path outside the project root is not an error.
      let project = spawnFeature.projectForPath(worktree) || registry.projects.find((p) => normPathKey(p.path) === normPathKey(worktree));
      if (!project) {
        const hinted = registry.projects.find((p) => p.name === String(body.project || "").trim());
        if (hinted) {
          const listed = await worktreeList(hinted.path).catch(() => []);
          if (listed.some((w) => normPathKey(w.path) === normPathKey(worktree))) project = hinted;
        }
      }
      if (!project) return sendJson(res, 400, { error: `${worktree} is not inside a known project, and is not one of its worktrees` });
      const base = String(project.mainBranch || "");
      if (!base) return sendJson(res, 400, { error: `${project.name} has no base branch to measure the branch against` });
      const remote = project.remote || null;
      const baseRef = remote ? `${remote}/${base}` : base;
      const row = await scanWorktree(worktree, { remoteRef: baseRef, mainBranch: base }, "fast");
      if (row.error) return sendJson(res, 400, { error: row.error });
      const preview = { project: project.name, base, baseRef, remote, branch: row.branch, worktree: worktree.replace(/\\/g, "/") };
      if (row.branch === base) {
        return sendJson(res, 409, { error: `${path.basename(worktree)} is on ${base} itself — there is no branch of its own to replay`, ...preview });
      }
      const dirty = Number(row.dirty) || 0;
      const untracked = Number(row.untracked) || 0;
      if (dirty || untracked) {
        return sendJson(res, 409, {
          error: `the tree is not clean (${dirty} modified, ${untracked} untracked) — a rebase would either refuse to start or carry somebody's unfinished work through the replay, so commit or stash first`,
          ...preview,
        });
      }
      // The reader's lock is a "not this tree" that outlives the process, and a replay rewrites the branch it names.
      const lock = locks.check({ project: project.name, path: worktree, branch: row.branch });
      if (lock.locked) return sendJson(res, 409, { error: `nothing was rebased: ${lock.reason}`, lock, ...preview });
      if (row.ahead === 0) return sendJson(res, 409, { error: `${row.branch} has no commits of its own off ${baseRef} — a replay would have nothing to move`, ...preview });
      // One replay per branch at a time: a second would drive the same index while the first is half-applied.
      const out = await writerLocks
        .with(
          rebaseKey(project.path, row.branch),
          () => rebaseWorktree({ worktree, branch: row.branch, parent: row.parent || null, baseRef, mainBranch: base, dryRun: body.dryRun === true, log }),
          { holder: `rebase ${row.branch}`, waitMs: 60000 },
        )
        .catch((e) => ({ ok: false, refused: "busy", error: String((e && e.message) || e) }));
      if (!out.ok) return sendJson(res, 409, { ...out, ...preview });
      // A dry run wrote nothing, so there is nothing to re-read and no replay to log: its answer is the plan. Sending
      // it here also keeps a second read of the same tree out of flight for the real press to queue behind.
      if (body.dryRun === true) {
        return sendJson(res, 200, {
          ...out,
          ...preview,
          published: Boolean(ownCopyOf(row)),
          row: store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(worktree)) || null,
        });
      }
      log(`rebase: ${row.branch} onto ${out.target} (${out.fromShort} -> ${out.toShort}, ${out.replayed} commit(s) replayed)`);
      // The board is a scan behind, and the whole point of the control is that the row shows the new tip: read this
      // one tree now (the same claim the next-read ring makes) instead of leaving a fresh replay looking un-rebased.
      // Waiting for the path to fall idle first is not politeness: `pool.run` DEDUPES per path, so a read issued while
      // a scan of this tree is still running would join that PRE-replay read and answer with the old tip. Any scan that
      // starts once the path is idle reads the replay, whoever asked for it, so the wait is bounded rather than a race.
      for (let waited = 0; waited < 30 && scheduler.pool.isBusy(worktree); waited += 1) {
        await new Promise((r) => setTimeout(r, 150));
      }
      {
        // The scheduler's own record of the project, not this route's: `ctxFor` reads the fetch/scan settings off it.
        const scanProject = scheduler.getProjects().find((p) => p.name === project.name) || project;
        scheduler.lastFast.set(`${project.name}::${worktree}`, Date.now());
        await scheduler.scanOne(scanProject, worktree, "full").catch(() => null);
      }
      broadcastSnapshot();
      // A branch with its own copy on the remote has just rewritten shas that copy still holds: the next push needs
      // `--force-with-lease`, and the page's banner says so rather than letting the Remote column look wrong.
      return sendJson(res, 200, { ...out, ...preview, published: Boolean(ownCopyOf(row)), row: store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(worktree)) || null });
    }

    // "Where should this go?" — the chip's third outcome, and the only thing it does: write the question down and
    // start nothing. It lands in the ledger the steward's plan reads, so the next plan lists it under "needs you".
    if (route === "/api/worktree/parent-question" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const project = (registry.projects || []).find((p) => p.name === String(body.project || "").trim()) || null;
      if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project || "(none)"}` });
      const row = store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(body.path)) || null;
      const question = questions.ask({
        project: project.name,
        path: body.path || row?.path || "",
        branch: body.branch || row?.branch || null,
        note: String(body.note || "").slice(0, 300),
        by: String(body.by || "the reader").slice(0, 80),
      });
      log(`steward: question recorded for ${question.branch || question.path} in ${project.name} — nothing was started`);
      return sendJson(res, 202, { ok: true, question, started: false });
    }

    if (route === "/api/parents" && req.method === "GET") {
      const name = String(url.searchParams.get("project") || "").trim();
      return sendJson(res, 200, { project: name || null, parents: parents.state(name || null) });
    }

    if (route === "/api/stats") {
      return sendJson(res, 200, {
        scheduler: scheduler.stats,
        pool: { size: pool.size, inFlight: pool.inFlight, queued: pool.queued, completed: pool.completed },
        scanQueue: pool.stats(),
        snapshot: snapshotCache.stats(),
        board: boardCache.stats(),
        invalidator: snapshotInvalidation,
        store: store.stats,
        // THE JOB STORE'S WRITER, ON THE SAME RECORD (queue row 1259): the window it waits out, whether a timer is
        // armed, the snapshot it is holding and for how long, any queued write still in flight, and the last write
        // and last flush with the reason each names itself. A pending write is a fact this panel publishes, so a
        // reader who sees the board go quiet can tell a write that is waiting from a write that never happened.
        jobs: { total: jobs.jobs.size, running: jobs.list().filter((j) => j.status === "running").length, persist: jobs.persistState(), ledger: jobs.runLedgerState() },
        clients: clients.size,
        // THE MAP'S SIX COUNTERS (row 975, R6): trees on the board, how many an active initiative holds, the rest,
        // and the queue's own rows, rows naming a tree, rows whose tree is filed, and rows naming a wave. `board` also
        // rides GET /api/initiatives (the tab's head), computed by the same function, so the two reads agree.
        initiatives: initiativeStats(),
      });
    }

    // Every deliverable this panel has recorded, newest first: `{version, cap, kept, nextSeq, seenSeq, seenAt,
    // unseenCount, at, entries}`. READ-ONLY and NOT token-gated, the same convention as GET /api/jobs in routes/jobs.js. A read
    // changes nothing, and a board opened on another machine has to be able to paint the list; the two writes beside
    // it (the seen watermark and the open) are the ones that carry a token. `seenSeq`/`unseenCount` come out of the
    // store's own record — the badge counts rows above the watermark and a GET never walks the list to do it.
    if (route === "/api/deliverables" && req.method === "GET") {
      const list = deliverables.list();
      // One field added per row, and the only one the Open control reads: the URL a tab can open, or null. It is
      // decided here because this process is the one that knows what it serves and what a repo is.
      return sendJson(res, 200, { ...list, entries: list.entries.map((e) => ({ ...e, href: deliverableHref(e) })) });
    }

    // ONE FILE AN ASSISTANT TURN HANDS OVER. A DELIVER line is read only when a run's final message lands, so a turn
    // with no settle of its own could write a report and never put it in this list - the gap the reader hit on a
    // question whose report he could not find again. This is the one sanctioned door for that caller: the write goes
    // through `Deliverables.append`, so the row it creates is the SAME record a worker's DELIVER writes (same dedupe,
    // same `at`, same age, same Open), and it is guarded exactly as a queue write is (`authorised`, the panel token).
    //
    // WHAT A TARGET MUST BE: a file or image has to sit inside an allowed root - the panel's own data directory, where
    // an assistant writes its reports, or the tree of the run the caller names by `jobId`/`thread`. Anything else is
    // refused by name and nothing is stored; a URL is stored as a link and needs no root, because it is not a file.
    // `clarify` names the card that presented the file when one did: a key alone is resolved against this panel's own
    // clarify history, so a row can never claim a card the panel cannot open.
    if (route === "/api/deliverables" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const payload = body && typeof body === "object" ? body : {};
      const target = String(payload.path ?? payload.target ?? "").trim();
      if (!target) return sendJson(res, 400, { error: "a delivered file needs a path (or a target, for a link)" });
      const kindWord = String(payload.kind || "").trim().toLowerCase();
      const kind = DELIVER_KINDS.includes(kindWord)
        ? kindWord
        : /^https?:\/\//i.test(target)
          ? "link"
          : IMAGE_SUFFIXES.includes(path.extname(target).toLowerCase())
            ? "image"
            : "file";
      // The run this hand-over belongs to, when the caller names one: its tree is the other allowed root, and its
      // thread/job id is what files the row under a queue task. A caller that names neither gets the data directory
      // alone, which is the honest boundary for an idle turn.
      const jobId = payload.jobId || payload.runId || null;
      const thread = payload.thread || null;
      const named = jobId ? jobs.get(String(jobId)) : thread ? jobs.firstOfThread(String(thread)) : null;
      const runTree = named ? jobTreePath(named) : "";
      // The durable half and the store half: an assistant's reports sit under the data directory, and a config whose
      // jobs file was pointed elsewhere (a sandbox, a second instance) keeps its state somewhere of its own. Both are
      // the panel's own ground, neither is a repository.
      const allowedRoots = [...new Set([config.dataDir, config.stateDir, runTree].filter(Boolean))];
      // The card, when the caller names one. A KEY ALONE is resolved out of this panel's clarify history, so the ref
      // carries the card's own seq and ask time; an object is taken only after the same validator the store applies.
      let clarify = payload.clarify || null;
      if (typeof clarify === "string") {
        const found = clarify.trim() ? jobs.clarifyHistory?.find?.(clarify.trim()) : null;
        if (!found) {
          return sendJson(res, 400, { error: `no clarify card ${clarify.trim() || "(empty)"} on this panel - name the key of a card it asked, or leave clarify out` });
        }
        clarify = { key: found.key, seq: found.seq, askedAt: found.askedAt, question: found.question };
      }
      const out = deliverables.append({
        kind,
        target,
        // `text` is the DELIVER grammar's word for a title, so both are read: a caller that learned the grammar on a
        // worker's line spells it the same way here.
        title: String(payload.text ?? payload.title ?? "").trim(),
        clarify,
        job: named || {},
        treePath: runTree || (payload.treePath ? String(payload.treePath) : null),
        project: payload.project || named?.project || null,
        agent: payload.agent || payload.assistantId || null,
        thread,
        jobId,
        turn: Number.isInteger(payload.turn) ? payload.turn : null,
        allowedRoots,
      });
      if (out.error) {
        // THE STORE'S OWN SENTENCE, and its own status: a target the roots refuse is a 403 (nothing was written), a
        // shape the store cannot read is a 400. A write that could not land is a 500 that says so.
        const status = out.saved === false ? 500 : /^outside the allowed roots/.test(String(out.refused || "")) ? 403 : 400;
        return sendJson(res, status, { error: out.error, refused: out.refused, roots: allowedRoots });
      }
      const entry = out.entry || null;
      return sendJson(res, out.added ? 201 : 200, {
        ok: true,
        added: out.added,
        updated: out.updated,
        entry: entry ? { ...entry, href: deliverableHref(entry) } : null,
      });
    }

    // ---- approvals: the human side of the Hermes approval-transport contract ---------------
    // The plugin (~/.hermes/plugins/worktree-panel) presents a redacted request here and polls
    // GET /api/approvals/<id>; the panel only records the human's choice. Policy, timeout and
    // fail-closed enforcement stay in Hermes.
    //
    // THE LIST IS WIDER THAN THE TRANSPORT'S QUEUE, on purpose. A run parked on a gateway approval never goes
    // through the plugin (the Runs API carries its own `approval.request`), so this read answered `pending: []`
    // beside a live job holding an answerable request with a 600 s window - the shape measured on 2026-12-18 and
    // the reason a run died of silence. `approvalFeed` merges the run's own approvals in, each saying `runApproval:
    // true`; the plugin does not read this list (it polls one id at a time), and a run's row is still answered
    // through the run's own route by the answer branch below.
    if (route === "/api/approvals" && req.method === "GET") {
      return sendJson(res, 200, { pending: approvalFeed({ approvals, jobs }) });
    }

    if (route === "/api/approvals" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      try {
        const request = approvals.present(body || {});
        log(`approval requested (${request.id}): ${request.command.slice(0, 90)}`);
        return sendJson(res, 202, { ok: true, id: request.id, allowed: request.allowed, timeoutSeconds: request.timeoutSeconds });
      } catch (e) {
        return sendJson(res, 400, { error: String((e && e.message) || e) });
      }
    }

    if (route === "/api/approvals/answer" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      // A RUN's own approval comes FIRST: the card the reader sees is drawn from the job and was never presented to
      // the CLI transport below, so its press belongs to `jobs.approve`, the same call the board's own box makes. Its
      // record settles through the bridge's hook at the moment the gateway takes (or refuses) the answer, so the
      // popup, the card and the history cannot disagree. `null` means "not a run approval": fall through.
      const runAnswer = await runApprovals.answer(body.id, body.choice, body.by || "reader");
      if (runAnswer) {
        const status = runAnswer.ok ? 200 : runAnswer.gone || runAnswer.code === "approval_not_pending" || runAnswer.code === "answer_in_flight" ? 409 : 400;
        return sendJson(res, status, runAnswer);
      }
      const r = approvals.answer(body.id, body.choice, body.by || "ui");
      // A CARD THE PANEL PARKED ITSELF comes last: the permission box on the board and the popup's row are the same
      // question, so a press in the popup reaches the same `remoteWrites.answer` the box uses - and its resume (a new
      // turnover branch, a merge, an initiative move) runs exactly as it would have from the box. `null` here means
      // the id is none of the three feeds.
      if (!r?.ok && remoteWrites.holds(body.id)) {
        const resume = remoteWrites.takeResume(body.id);
        const out = remoteWrites.answer(body.id, body.choice, { by: body.by || "reader" });
        if (!out.ok) return sendJson(res, 409, out);
        let resumed = null;
        if (resume && out.choice !== "deny") {
          try {
            resumed = await resume();
            log(`remote-write ${body.id}: the granted change was resumed from the permission history`);
          } catch (e) {
            resumed = { error: String((e && e.message) || e) };
            log(`remote-write ${body.id}: resuming the granted change failed - ${resumed.error}`);
          }
        }
        return sendJson(res, 200, { ...out, resumed, state: remoteWrites.state() });
      }
      // A PERSON'S PRESS, written down: the store records the choice that was accepted, who sent it and when, from the
      // same call that closed the request. A refused answer records nothing - no decision was made, and the history
      // must not grow one.
      if (r?.ok) permissionsHistory.answered(body.id, { choice: r.choice, by: String(body.by || "reader") });
      return sendJson(res, r.ok ? 200 : 409, r);
    }

    // The one control an ORPHANED ask may offer. Its asker is gone, so Allow once / Deny would record a choice no
    // process will collect; dismissing it says so in the record and takes the card off every page. A LIVE request is
    // refused by name: dismissing it would deny a writer that is still waiting without telling it anything.
    if (route === "/api/approvals/dismiss" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const id = String(body?.id || "").trim();
      if (!id) return sendJson(res, 400, { error: "a dismiss needs the request id" });
      const why = "the asker was gone; the reader dismissed it";
      // A RUN'S OWN APPROVAL COMES FIRST. Its asker is the gateway run, and the run is still parked on a control
      // nobody will collect: dismissing the record alone would leave the run waiting for ever (the exact shape that
      // killed three runs on 2026-12-07). `dismissRunApproval` ENDS the run through the board's stop endpoint - the
      // card is settled, its files saved, its tree released - and only then takes the record away. `null` means the
      // id is not a run approval, and the transport's own dismiss below owns it.
      const runDismiss = await dismissRunApproval({ jobs, approvals, permissions: permissionsHistory, id, by: body.by || "reader", why });
      if (runDismiss) {
        if (!runDismiss.ok) return sendJson(res, runDismiss.end?.code === "unknown_job" ? 404 : 400, runDismiss.end || runDismiss);
        return sendJson(res, 200, runDismiss);
      }
      const card = remoteWrites.holds(id);
      const out = card ? remoteWrites.dismiss(id, { by: body.by || "reader" }) : approvals.dismiss(id, body.by || "reader");
      if (!out?.ok) return sendJson(res, 409, out || { error: "unknown or already-resolved request" });
      permissionsHistory.expired(id, { why });
      return sendJson(res, 200, card ? { ...out, state: remoteWrites.state() } : out);
    }

    if (route.startsWith("/api/approvals/") && req.method === "GET") {
      const id = decodeURIComponent(route.slice("/api/approvals/".length));
      return sendJson(res, 200, approvals.poll(id));
    }

    // ---- the TODO list of one worktree -------------------------------------------------------------------------
    // Read on demand (the row carries its own copy in /api/state; this is for the expanded strip's journal and for a
    // check that wants the whole list), and written by the reader's own buttons. Every write is stamped
    // `by: "reader"` and every refusal comes back WITH its reason — the page says it rather than looking like a
    // press that did nothing.
    if (route === "/api/todos" && req.method === "GET") {
      const key = todos.keyFor({ project: url.searchParams.get("project"), path: url.searchParams.get("path") || url.searchParams.get("tree") });
      if (!key) return sendJson(res, 400, { error: "a worktree is required: pass project and path (the row's own key)" });
      const rec = todos.list(key);
      return sendJson(res, 200, { key, list: rec ? { project: rec.project, path: rec.path, items: rec.items, proposal: rec.proposal || [], journal: rec.journal } : null, summary: todos.summary(key) });
    }

    if (route === "/api/todos" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const op = String(body?.op || "").toLowerCase();
      const args = {
        project: body?.project || null,
        path: body?.path || null,
        id: body?.id === undefined || body?.id === null || body?.id === "" ? null : Number(body.id),
        text: body?.text ?? "",
        note: body?.note ?? null,
        files: Array.isArray(body?.files) ? body.files : null,
        by: "reader",
        owner: null,
        from: "reader",
      };
      let r;
      if (op === "add") r = todos.write({ ...args, op: "add" });
      else if (op === "edit") r = todos.write({ ...args, op: "edit" });
      else if (op === "note") r = todos.write({ ...args, op: "note" });
      else if (op === "files") r = todos.write({ ...args, op: "files" });
      else if (["done", "doing", "drop", "dropped", "reopen", "todo"].includes(op)) r = todos.setStatus({ ...args, op });
      else r = { ok: false, error: `unknown todo op “${op || "(none)"}” — one of add, edit, note, done, doing, drop, reopen` };
      if (r.ok) broadcastTodos();
      return sendJson(res, r.ok ? 200 : 400, {
        ok: Boolean(r.ok),
        error: r.error || null,
        message: r.ok ? todoSay(op, r.item) : null,
        key: r.key || null,
        summary: r.key ? todos.summary(r.key) : null,
        journal: r.list ? r.list.journal.slice(-6) : [],
      });
    }

    // ---- the review lane ------------------------------------------------------------------------------
    // What a finished run left behind, and whether the reader has checked it. GET is the whole record (the page
    // counts from the ROWS, so a stale entry can never inflate the header badge); POST is the reader's own press.
    if (route === "/api/review" && req.method === "GET") {
      const asked = String(url.searchParams.get("path") || url.searchParams.get("tree") || "").trim();
      if (asked) {
        const rec = reviews.forRow(null, asked);
        return sendJson(res, 200, { path: rec?.path || null, review: rec, count: reviews.count() });
      }
      return sendJson(res, 200, reviews.state());
    }

    if (route === "/api/review" && req.method === "POST") {
      if (!authorised(req)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const op = String(body?.op || "reviewed").toLowerCase();
      const treePath = body?.path || body?.tree || null;
      const project = body?.project || null;
      let r;
      if (op === "reviewed") r = reviews.markReviewed({ project, path: treePath, by: "reader" });
      else if (op === "review-all" || op === "all") r = reviews.markAll({ by: "reader" });
      else r = { ok: false, error: `unknown review op “${op || "(none)"}” - one of reviewed, review-all` };
      // The reviewer's press changes a row: the same full snapshot the TODO press sends, so the marker, the card and
      // the header count all repaint from one answer. The row itself rides back too, so a page that paints from the
      // answer is correct even if its socket is asleep.
      if (r.ok) broadcastReviews();
      return sendJson(res, r.ok ? 200 : 400, {
        ok: Boolean(r.ok),
        error: r.error || null,
        changed: Boolean(r.changed),
        message: r.say || null,
        count: reviews.count(),
        row: treePath ? reviewRow(project, treePath) : null,
      });
    }

    // ---- who may put a branch on a remote ------------------------------------------------------------
    // The page's own view of it: what is parked, what the setting is, and which trees carry the guard.
    if (route === "/api/remote-write/state" && req.method === "GET") {
      return sendJson(res, 200, {
        ...remoteWrites.state(),
        policies: POLICIES,
        defaultPolicy: DEFAULT_POLICY,
        configPath: CONFIG_PATH,
        guards: guardReport(),
      });
    }

    // WHAT WOULD A PUSH MEET? The two controls resolved for ONE checkout, in the shape an assistant can read without
    // knowing config.json exists. `?path=` names the tree (a subdirectory of a project resolves to the project that
    // owns it, the same longest-prefix rule the reply brief uses), `?project=` names a row; `?branch=` names the ref
    // and `?new=1` says it does not exist on the remote yet. Without a branch the answer reports both controls, and
    // `ask` is true when EITHER of them would park — the safe reading for a caller that has not said which it means.
    if (route === "/api/remote-write/allow-push" && req.method === "GET") {
      const asked = String(url.searchParams.get("path") || url.searchParams.get("worktree") || "").trim();
      const named = String(url.searchParams.get("project") || "").trim();
      const project = (named ? (registry.projects || []).find((p) => p.name === named) || null : null) || (asked ? projectOfTree(asked) : null);
      const branch = String(url.searchParams.get("branch") || "").trim();
      const isNew = url.searchParams.get("new") === "1" || url.searchParams.get("new") === "true";
      const answer = resolvePushPermissions(project || {}, config);
      // THE TREE'S OWN KIND, when the path names a tree the panel cut: a recorded local-only kind REFUSES the push by
      // name - only a turnover tree, or one the reader personally lifted, may be granted one (lib/push-permissions.js
      // `treeKindRefusal`). A tree with no record is decided by the controls exactly as before.
      const kindRec = asked ? jobs.treeKindFor({ tree: asked, branch }) : null;
      const kindArgs = { tree: asked || null, kind: kindRec?.kind || null, lifted: kindRec?.lifted === true, preLiftedBy: kindRec?.preLiftedBy || null };
      const settled = branch
        ? pushPermissionFor(answer, { branch, isNew, ...kindArgs })
        : { permission: pushModeFor(answer, kindArgs), reason: treeKindRefusal(kindArgs) || "" };
      const answered = settled.permission;
      const remote = String(project?.remote || "");
      const where = project?.name ? `${project.name}${asked ? ` (${cleanPath(asked)})` : ""}` : asked ? cleanPath(asked) : "";
      return sendJson(res, 200, {
        ok: true,
        path: cleanPath(asked || project?.path || "") || null,
        project: project?.name || null,
        remote: remote || null,
        repo: answer.repo,
        repoLabel: answer.repoLabel,
        forced: answer.forced,
        newBranches: answer.newBranches,
        existingBranches: answer.existingBranches,
        newSource: answer.newSource,
        existingSource: answer.existingSource,
        branch: branch || null,
        isNew: Boolean(branch) && isNew,
        // What the assistant may DO, not only what the settings say: allow = go ahead, ask = clarify first,
        // refuse = do not push at all and do not offer the box.
        permission: answered,
        // The tree's kind, when a cut recorded one, and the sentence behind the answer: "refused" alone sends a reader
        // hunting a setting that is not the cause.
        kind: kindRec?.kind || null,
        kindLifted: kindRec?.lifted === true,
        reason: settled.reason || null,
        ask: answered === "ask",
        denied: answered === "refuse",
        say:
          answered === "refuse"
            ? settled.reason
              ? `${settled.reason}. Nothing may be pushed there, and no permission box is offered.`
              : `A push from ${where || "that checkout"} is refused outright by its push control (never) - nothing may be pushed there, and no permission box is offered.`
            : answered === "allow"
              ? `A push from ${where || "that checkout"} to ${remote || "its remote"} goes through without a question${branch ? ` for ${branch}` : ""}. It is a permission, not an instruction — push only when the work is meant to land.`
              : `A push from ${where || "that checkout"} parks on the reader's permission box, one grant for one push. Ask the reader with a clarify, or report the branch instead.`,
      });
    }

    // THE GUARD REPORTING A WRITE IT ALREADY ALLOWED. When the guard's own policy file says `allow` (or the tree is
    // marked landing) the hook returns before /request, so this is the only way the panel hears about a push nobody
    // was asked about. Best effort on the hook's side — 2 s and a swallowed exit status — because a panel that is
    // down must never hold up a push its policy already permits. Nothing is drawn here: the record is confirmed
    // against the remote and only then broadcast as a review card.
    if (route === "/api/remote-write/report" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const worktree = String(body.worktree || "");
      const branch = String(body.branch || "");
      const found = spawnFeature.projectForPath(worktree);
      const remote = String(body.remote || "") || found?.remote || "";
      const rec = remoteWrites.review({
        kind: "push",
        worktree,
        project: found?.name || "",
        branch,
        remote,
        refs: String(body.refs || ""),
        why: String(body.why || "the policy in this tree allows remote writes without asking"),
        command: `git push ${remote || "<remote>"} ${branch || "<branch>"}   — from ${cleanPath(worktree)} (allowed without asking)`,
      });
      return sendJson(res, 200, { ok: true, id: rec.id });
    }

    // THE GUARD ASKING. A worktree whose push control says always-ask (or name-gate and the name does not pass)
    // reaches here (lib/push-guard.js writes the hook that calls it) and this is what draws the permission box.
    // Three answers, and the hook reads them off the body:
    //   allowed:true          — go ahead (the control allows it, the tree was started to land, or a grant stands)
    //   refused:true          — no, and no question to ask (the control is never)
    //   id + deadline         — a question is parked in the dock; the hook polls the status route for the answer
    if (route === "/api/remote-write/request" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const worktree = String(body.worktree || "");
      // The project that owns this tree decides, from ITS two controls: a new branch and an existing one can carry
      // different answers, and a push of several refs is decided by the strictest of them.
      const found = spawnFeature.projectForPath(worktree);
      const policy = policyForProject(found, config.remoteBranchPolicy);
      const push = resolvePushPermissions(found || {}, config);
      const listed = branchesInPushRefs(body.refs);
      const pushed = listed.length
        ? listed
        : [{ branch: String(body.branch || ""), isNew: body.isNew === true }];
      // The tree's own kind decides FIRST, and it REFUSES: a recorded local-only tree gets no card and no grant - only
      // a turnover tree, or one the reader personally lifted, may be granted a push. `never` still refuses without a
      // box, which is why the mode is computed before the decision.
      const kindRec = jobs.treeKindFor({ tree: worktree, branch: String(body.branch || "") });
      const kindArgs = { tree: worktree, kind: kindRec?.kind || null, lifted: kindRec?.lifted === true, preLiftedBy: kindRec?.preLiftedBy || null };
      const mode = strictestPermission(pushed.map((b) => permissionForPush(push, { ...b, ...kindArgs })));
      const decision = remoteWrites.decision(worktree, policy, { pushMode: mode, kindRefusal: treeKindRefusal(kindArgs) });
      if (decision.allowed) {
        // A one-shot grant is spent by the write it was given for.
        if (decision.consume) remoteWrites.spend(worktree);
        // A write NOBODY WAS ASKED ABOUT is still a write somebody made. It comes back as a review card once the
        // remote confirms it (remoteWrites.setVerifier), with Keep and one named Unwind: the reader's stated
        // preference is to see what a standing permission did, not only what it was asked about.
        remoteWrites.review({
          kind: "push",
          worktree,
          project: found?.name || "",
          branch: String(body.branch || ""),
          remote: String(body.remote || "") || found?.remote || "",
          refs: String(body.refs || ""),
          why: decision.why,
          command: `git push ${String(body.remote || "origin")} ${String(body.branch || "<branch>")}   — from ${cleanPath(worktree)}`,
        });
        return sendJson(res, 200, { allowed: true, why: decision.why, permission: mode, newBranches: push.newBranches, existingBranches: push.existingBranches, repo: push.repo, forced: push.forced, policy });
      }
      if (!decision.ask) {
        log(`remote write refused without asking: ${cleanPath(worktree)} (${decision.why}, ${push.repo} new ${push.newBranches} / existing ${push.existingBranches})`);
        return sendJson(res, 200, { allowed: false, refused: true, why: decision.why, permission: mode, newBranches: push.newBranches, existingBranches: push.existingBranches, repo: push.repo, forced: push.forced, policy });
      }
      const remote = String(body.remote || "") || found?.remote || "";
      const branch = String(body.branch || "");
      const req0 = remoteWrites.request({
        kind: "push",
        worktree,
        project: found?.name || "",
        branch,
        remote,
        refs: String(body.refs || ""),
        title: `${path.basename(worktree || "") || worktree} wants to push`,
        command: `git push ${remote || "<remote>"} ${branch || "<branch>"}   — from ${cleanPath(worktree)}${body.remoteUrl ? ` (${String(body.remoteUrl).slice(0, 120)})` : ""}`,
        description: `${decision.why ? `${decision.why}. ` : ""}a worker is trying to put a branch on the remote. Nothing is pushed until you answer, one grant covers one push from this tree, and Deny leaves the remote untouched.`,
      });
      return sendJson(res, 200, {
        allowed: false,
        id: req0.id,
        deadline: req0.deadline,
        timeoutSeconds: req0.timeoutSeconds,
        policy,
        why: `${policy === "local-only" ? "local only" : policy} — this push is parked on your permission box`,
      });
    }

    // What the parked hook long-polls. A request nobody answered reads as `deny` once its window closes.
    if (route === "/api/remote-write/status" && req.method === "GET") {
      const id = url.searchParams.get("id") || "";
      const st = remoteWrites.poll(id);
      // The one-shot grant is handed to the hook that asked for it: it is spent as soon as the hook has been told,
      // so a second push cannot ride the same answer.
      if (st.status === "answered" && st.choice === "once") remoteWrites.spend(remoteWrites.treeOfDecision(id));
      return sendJson(res, 200, st);
    }

    // The reader's answer, from the panel's own permission box. Same four choices, same semantics as an approval:
    // once / this session / always (which IS the setting) / deny. Anything the question was parked on is resumed
    // here — the panel's own merge flow starts only after a yes.
    if (route === "/api/remote-write/answer" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const id = String(body.id || "");
      // Read the resumable action BEFORE the answer clears the request, and never twice: a second press finds
      // nothing to run.
      const resume = remoteWrites.takeResume(id);
      const out = remoteWrites.answer(id, body.choice, { by: body.by || "reader" });
      if (!out.ok) return sendJson(res, 409, out);
      let resumed = null;
      if (resume && out.choice !== "deny") {
        try {
          resumed = await resume();
          // AN ALLOWANCE THAT STARTED NOTHING IS A FAILURE, and the log has to say so: a resume that answers `ok:
          // false` (the container cut but no worker could be started, a branch allowed with no agent card) used to
          // read `resumed (ok)` because the result carries no `status`, which is the record a reader trusts instead
          // of the tree. The reason travels with it, so the row this answer is about can be found and finished.
          if (resumed && resumed.ok === false) log(`remote-write ${id}: the granted write was NOT resumed - ${resumed.error || "the answer's own action started nothing"}`);
          else log(`remote-write ${id}: the granted write was resumed (${resumed?.status || "ok"})`);
        } catch (e) {
          resumed = { status: 500, error: String((e && e.message) || e) };
          log(`remote-write ${id}: resuming the granted write failed — ${resumed.error}`);
        }
      }
      return sendJson(res, 200, { ...out, resumed, state: remoteWrites.state() });
    }

    // KEEP an auto-allowed write: the record goes, the write stands. Nothing is run.
    if (route === "/api/remote-write/review" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const out = remoteWrites.keepReview(String(body.id || ""));
      return sendJson(res, out.ok ? 200 : 404, out);
    }

    // UNWIND an auto-allowed write, and the only place an inverse is ever run. The page sends the record's ID and
    // nothing else: the command is the record's own (`unwindFor` built it when the remote confirmed the write), so a
    // client cannot name a command here. A remote branch delete is its own confirmation — the button the reader
    // pressed spelled it out — and nothing else is runnable: a write with no safe inverse only ever offers a drafted
    // message, which the reader sends (or does not). Nothing auto-executes.
    if (route === "/api/remote-write/unwind" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const id = String(body.id || "");
      const rec = remoteWrites.reviewFor(id);
      if (!rec) return sendJson(res, 404, { error: "unknown review — nothing to unwind" });
      const plan = rec.unwind || remoteWrites.unwindFor(rec);
      if (!plan || plan.type !== "delete-branch") {
        return sendJson(res, 409, { error: "that write has no safe inverse — the card offers a message to the agent instead", unwind: plan });
      }
      const worktree = String(rec.worktree || "");
      const remote = String(rec.remote || "");
      const branch = String(rec.branch || "").replace(/^refs\/heads\//, "");
      const tree = await stat(worktree).catch(() => null);
      if (!tree || !tree.isDirectory()) {
        return sendJson(res, 409, { error: `cannot unwind: ${worktree || "(no tree)"} is not a directory any more` });
      }
      const remotes = await gitIn(worktree, ["remote"], 10000);
      const names = remotes.ok ? remotes.out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
      if (!names.includes(remote)) {
        return sendJson(res, 409, { error: `cannot unwind: ${remote || "(no remote)"} is not a remote of that tree (${names.join(", ") || "none"})` });
      }
      // The record's own `unwindFor` already refused a protected or unshaped branch; this is the second fence, on the
      // value that is about to be passed to git, so a hand-edited record cannot turn the delete into something else.
      if (!branch.includes("/") || /^(main|master|trunk|develop|development|release|head|next)$/i.test(branch)) {
        return sendJson(res, 409, { error: `refusing to delete ${remote}/${branch}: that is not a feature branch` });
      }
      try {
        // WTGUI_PUSH_GRANT is the guard's own documented bypass, used deliberately: the reader pressed a button that
        // named this delete, and a permission box asking the panel to allow the panel would be a loop, not a check.
        // The delete is the ONLY command this route runs, from the record's branch and remote and nothing in the body.
        const run = await execP("git", ["-C", worktree, "push", remote, "--delete", branch], {
          timeout: 60_000,
          windowsHide: true,
          env: { ...process.env, WTGUI_PUSH_GRANT: "1", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "echo" },
        });
        const text = `${run.stdout || ""}\n${run.stderr || ""}`.split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean).join(" · ");
        const out = remoteWrites.markUnwound(id, { did: plan.label });
        log(`remote-write review ${id}: unwound — ${plan.command}: ${text || "no output"}`);
        return sendJson(res, 200, { ok: true, review: out ? remoteWrites.publicReview(out) : null, did: plan.label });
      } catch (e) {
        const text = `${e.stdout || ""}\n${e.stderr || ""}`.split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean).join(" · ");
        // A branch that is already gone is the outcome the reader asked for, not a failure to dress up as one.
        if (/remote ref does not exist|does not exist|unable to delete/i.test(text)) {
          const out = remoteWrites.markUnwound(id, { did: plan.label, alreadyGone: true });
          log(`remote-write review ${id}: ${remote}/${branch} was already gone — nothing to delete`);
          return sendJson(res, 200, { ok: true, alreadyGone: true, review: out ? remoteWrites.publicReview(out) : null, did: plan.label });
        }
        log(`remote-write review ${id}: the delete of ${remote}/${branch} failed — ${text || String((e && e.message) || e)}`);
        return sendJson(res, 502, { error: `the delete failed: ${text || String((e && e.message) || e)}` });
      }
    }

    // Put the guard in (or take it out of) the worktrees of a project, or in every local-only tree the board
    // knows. The automatic path is the panel's own worktree creation; this is the deliberate one, for trees that
    // were cut before the guard existed.
    if (route === "/api/remote-write/guard" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const action = String(body.action || "install").toLowerCase();
      const one = String(body.path || "").trim();
      if (action === "remove") {
        if (!one) return sendJson(res, 400, { error: "path is required to remove the guard" });
        const out = await uninstallGuard({ worktree: path.resolve(one), log });
        delete guardRecord.trees[normTree(one)];
        writeGuardRecord();
        return sendJson(res, out.ok ? 200 : 500, { ...out, guards: guardReport() });
      }
      const targets = [];
      if (one) {
        targets.push({ tree: path.resolve(one), projectPath: null });
      } else if (String(body.project || "").trim()) {
        const project = registry.projects.find((p) => p.name === String(body.project).trim());
        if (!project) return sendJson(res, 404, { error: `unknown project: ${body.project}` });
        for (const row of scheduler.store.rowsFor(project.name)) targets.push({ tree: row.path, projectPath: project.path, project: project.name, branch: row.branch });
      } else {
        // Every LOCAL-ONLY tree the board holds: a branch that exists on the remote is not one of these, and the
        // project's own checkout is never touched (the reader pushes there himself).
        for (const project of registry.projects) {
          for (const row of scheduler.store.rowsFor(project.name)) {
            if (normPathKey(row.path) === normPathKey(project.path)) continue;
            if (row.remoteBranch === "exists") continue;
            targets.push({ tree: row.path, projectPath: project.path, project: project.name, branch: row.branch });
          }
        }
      }
      const done = [];
      for (const t of targets) {
        if (!t.projectPath) {
          const proj = spawnFeature.projectForPath(t.tree);
          t.projectPath = proj?.path || t.tree;
          t.project = proj?.name || null;
        }
        // Idempotent, and never a reason to fail the request: one tree that cannot take a hooks path (a directory
        // held open, a git dir that is not there) is reported and the rest carry on.
        const out = await installGuardFor({ projectPath: t.projectPath, worktree: t.tree, branch: t.branch, project: t.project }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
        done.push({ tree: cleanPath(t.tree), ok: Boolean(out.ok), error: out.error || null, dir: out.dir || null, shims: out.shims || [] });
      }
      log(`push guard: install asked for ${done.length} worktree(s), ${done.filter((d) => d.ok).length} ok`);
      return sendJson(res, 200, { ok: true, installed: done.filter((d) => d.ok).length, failed: done.filter((d) => !d.ok).length, trees: done, guards: guardReport() });
    }
    // Preview the exact request that would be sent — the confirm affordance.
    if (route === "/api/agents/preview" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      return sendJson(res, 200, await spawnFeature.previewPayload(body));
    }

    if (route === "/api/agents" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      // Which project, and which directory: the directory is the ground truth, so a stale project
      // picker is corrected here, before anything downstream reads it.
      const aimed = spawnFeature.targetForSpawn(body);
      if (!aimed.ok) return sendJson(res, 400, { error: aimed.error });
      if (aimed.project !== undefined) body.project = aimed.project;
      if (body.dryRun) return sendJson(res, 200, spawnFeature.dryRunPayload(body, aimed.target));
      // Refuse before promising a job: a stopped gateway or a missing key is the answer to "why did
      // nothing happen", not a card that says "starting" forever.
      const linked = await spawnFeature.linkSpawn(body, aimed.target, aimed.cwdProject);
      if (!linked.ok) return sendJson(res, linked.status, linked.payload);
      // THE READER'S OWN CARD STATES A KIND TOO. The card has no kind control, and a cut with no word is refused
      // (lib/branch-kind.js `planCut`), so the panel states the one a plain New-agent run is: a tree of its own on its
      // own branch that commits and never lands on its own - research. A caller that sends `kind` keeps its word; a
      // SPAWN line always carries one, which `startSpawn` checks before this route is reached.
      const job = await jobs.create({ ...body, ...linked.fields, kind: kindFromAnswer(body.kind) || "research" });
      return sendJson(res, 202, { job });
    }

    // Continue a conversation: same named thread, no new worktree, run where the agent is.
    // A repo with no commits cannot host a worktree (there is no HEAD to branch from), and the spawn
    // refuses with that reason. This is the one-line fix that reason asks for: an EMPTY commit, so no
    // file is invented for the repo, and never a push — the commit stays local.
    if (route === "/api/repo/first-commit" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const target = path.resolve(String(body.path || "").trim());
      const info = await stat(target).catch(() => null);
      if (!info || !info.isDirectory()) return sendJson(res, 404, { error: `no such directory: ${target}` });
      const repoCheck = await gitIn(target, ["rev-parse", "--git-dir"], 15000);
      if (!repoCheck.ok) return sendJson(res, 400, { error: `${target} is not a git repository` });
      const head = await gitIn(target, ["rev-parse", "--verify", "--quiet", "HEAD"], 15000);
      if (head.ok) {
        const sha = await gitIn(target, ["rev-parse", "--short", "HEAD"], 10000);
        return sendJson(res, 409, { error: `${target} already has commits (${String(sha.out || "").trim()})`, alreadyCommitted: true });
      }
      const message = String(body.message || "Initial commit").slice(0, 200);
      const args = ["commit", "--allow-empty", "-m", message];
      let made = await gitIn(target, args, 30000);
      if (!made.ok && /tell me who you are|unable to auto-detect email|empty ident|Please tell me who/i.test(String(made.err || made.out || ""))) {
        // No identity configured on this machine: a local bot identity keeps the commit local and
        // attributable instead of failing on a prompt no one can answer.
        made = await gitIn(target, ["-c", "user.name=Hermes Panel", "-c", "user.email=panel@localhost", ...args], 30000);
      }
      if (!made.ok) return sendJson(res, 400, { error: String(made.err || made.out || "git commit failed").slice(0, 400) });
      const sha = await gitIn(target, ["rev-parse", "--short", "HEAD"], 10000);
      log(`first commit made in ${target} (${String(sha.out || "").trim()}) — local only, nothing pushed`);
      // The registry still has this repo down as empty, and a full rediscovery takes a sweep. The reader
      // is looking at a disabled spawn button and the very warning this fixed, so flip the one fact that
      // changed right here; the background refresh fills in the rest (head, branch) when it lands.
      const proj = registry.projects.find((x) => normPathKey(x.path) === normPathKey(target));
      if (proj) {
        proj.empty = false;
        registry.saveCache();
      }
      void registry.refresh();
      return sendJson(res, 201, { ok: true, path: target, sha: String(sha.out || "").trim(), message });
    }

    // A pasted or dropped document is stored on disk and its ABSOLUTE path goes into the prompt. The
    // gateway's runs API has no attachment field, but the agent has file tools — and an absolute path
    // is independent of the run's cwd, which this gateway does not honour anyway.
    if (route === "/api/attachments" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const LIMIT = 25 * 1024 * 1024;
      let bytes;
      try {
        bytes = await readRawBody(req, LIMIT);
      } catch (e) {
        return sendJson(res, e.tooLarge ? 413 : 400, { error: String(e.message || e) });
      }
      if (!bytes || !bytes.length) return sendJson(res, 400, { error: "empty attachment" });
      let name = "";
      try {
        name = decodeURIComponent(String(req.headers["x-filename"] || "").replace(/\+/g, " "));
      } catch {
        name = "";
      }
      name = path.basename(name || "pasted-file").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 120) || "pasted-file";
      // Under the data directory, never inside the checkout: an attachment is state the panel keeps, and its
      // absolute path is what goes into the run's prompt (lib/paths.js owns the default).
      const dir = config.attachmentsDir;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const target = path.join(dir, `${stamp}-${name}`);
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(target, bytes);
      } catch (e) {
        return sendJson(res, 500, { error: `could not store the attachment: ${String((e && e.message) || e)}` });
      }
      const type = String(req.headers["content-type"] || "application/octet-stream");
      log(`attachment stored (${bytes.length} bytes): ${target}`);
      return sendJson(res, 201, { path: target.replace(/\\/g, "/"), name, bytes: bytes.length, type });
    }

    if (route === "/api/threads/model" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const thread = String(body.thread || "").trim();
      if (!thread) return sendJson(res, 400, { error: "thread is required" });
      return sendJson(res, 200, jobs.setThreadModel(thread, body.model));
    }

    if (route === "/api/threads/context" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const thread = String(body.thread || "").trim();
      if (!thread) return sendJson(res, 400, { error: "thread is required" });
      return sendJson(res, 200, jobs.setThreadContext(thread, body.limit));
    }

    if (route === "/api/agents/reply" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const text = String(body.text || "").trim();
      if (!text) return sendJson(res, 400, { error: "reply text is required" });
      // The assistant's thread is answered through its own route: the scratchpad and the board digest ride
      // with the turn, and a plain reply here would start a turn that has neither. Every assistant's thread is
      // named here, not just the first one's — a second assistant answered through this route would run with no
      // preamble and no role at all.
      const assistantThread = assistant ? assistant.isAssistantThread(String(body.thread || "")) : String(body.thread || "") === ASSISTANT_THREAD;
      if (assistantThread) {
        return sendJson(res, 400, { error: "the assistant's thread is answered through /api/assistant/say" });
      }
      const origin = body.origin && typeof body.origin === "object" ? body.origin : null;
      // The turn itself is `startThreadReply`, shared with the stage timer's wake: a wake that went through a second
      // copy of this path would be a turn with a different tree, model or landing paragraph than a reader's reply.
      const out = await startThreadReply({
        thread: String(body.thread || ""),
        text,
        origin,
        model: body.model,
        budget: body.budget,
        maxTurns: body.maxTurns,
        yolo: body.yolo,
      });
      return sendJson(res, out.status, out.body);
    }

    // ---- the reader's held reply: one record, four actions --------------------------------------------
    // A message typed while its agent is still turning. The page writes it HERE before any turn is accepted, so a
    // restart (a panel bounce, a reloaded tab, a dead node process) finds it again, and its attachments with it. The
    // panel also replays it on boot (see `replayHeldReplies`), which is why the answer to `add` is a RECORD and not a
    // turn: nothing starts until the thread is free.
    if (route === "/api/held-replies" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      const view = heldReplies.view();
      return sendJson(res, 200, {
        replies: thread ? view.replies.filter((r) => r.thread === thread) : view.replies,
        counts: view.counts,
        file: view.file,
      });
    }

    if (route === "/api/held-replies" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const action = String(body.action || "add");
      const id = String(body.id || "").trim();
      if (action === "add") {
        const thread = String(body.thread || "").trim();
        if (!thread) return sendJson(res, 400, { error: "thread is required" });
        // A hold is only worth storing for a thread this panel has: a record for an unknown thread could never be
        // replayed, and it would sit in the store looking like owed work for ever.
        if (!jobs.firstOfThread(thread)) return sendJson(res, 404, { error: `unknown thread: ${thread}` });
        try {
          const out = heldReplies.add({
            id: id || null,
            thread,
            text: body.text,
            attachments: body.attachments,
            at: Number(body.at) || null,
            // What KIND of message the page queued (a clarify re-ask names itself), so the panel's own replay starts it
            // as that kind too, and never as an answer to the question the re-ask quotes.
            origin: body.origin,
          });
          armHeldDrain();
          // A thread that is already free does not need to wait for the clock: the drain sends it now. The page's own
          // press follows the same record, and the claim decides which of the two wins.
          void drainHeldReplies({ why: "a hold arrived" });
          return sendJson(res, out.added ? 201 : 200, { ok: true, added: out.added, reply: out.reply, counts: heldReplies.view().counts });
        } catch (e) {
          const code = String((e && e.code) || "");
          if (/^held-/.test(code)) return sendJson(res, 400, { error: String((e && e.message) || e), code });
          return sendJson(res, 500, { error: String((e && e.message) || e) });
        }
      }
      if (action === "edit") {
        const out = heldReplies.edit(id, body.text);
        if (!out.ok) return sendJson(res, /^no such/.test(out.why) ? 404 : 409, { error: out.why, code: "held-edit" });
        return sendJson(res, 200, { ok: true, reply: out.reply, counts: heldReplies.view().counts });
      }
      if (action === "cancel") {
        const out = heldReplies.cancel(id, String(body.reason || "the reader took it back"));
        if (!out.ok) return sendJson(res, 409, { error: out.why, code: "held-cancel", state: out.state || null });
        heldFailureLogged.delete(id);
        return sendJson(res, 200, { ok: true, reply: out.reply, changed: Boolean(out.changed), counts: heldReplies.view().counts });
      }
      if (action === "retry") {
        // The card's Retry on a parked record. Only a parked one may be revived: a held one is already waiting, and a
        // settled one is not the reader's to reopen. The drain asks the thread again at once; if the reason is still
        // there it backs off (or parks again) rather than looping.
        const out = heldReplies.retry(id);
        if (!out.ok) return sendJson(res, /^no such/.test(out.why) ? 404 : 409, { error: out.why, code: "held-retry", state: heldReplies.get(id)?.state || null });
        heldFailureLogged.delete(id);
        armHeldDrain();
        void drainHeldReplies({ why: "retry" });
        return sendJson(res, 200, { ok: true, reply: out.reply, counts: heldReplies.view().counts });
      }
      if (action === "send") {
        const entry = heldReplies.get(id);
        if (!entry) return sendJson(res, 404, { error: "no such held reply", code: "held-gone", gone: true });
        const out = await sendHeldReply(entry, { by: "reader" });
        armHeldDrain();
        if (out.ok) return sendJson(res, 202, { ok: true, job: out.job, counts: heldReplies.view().counts });
        // `gone` is the one answer the page MUST drop its copy on (it was sent, or taken back, already). Everything
        // else leaves the record owed a turn, and the page keeps it exactly where it was.
        return sendJson(res, out.gone ? 409 : 409, {
          error: out.why || "the held reply could not start",
          code: out.gone ? "held-gone" : "held-waiting",
          gone: Boolean(out.gone),
          busy: Boolean(out.busy),
          parked: Boolean(out.parked),
          state: out.state || "held",
          counts: heldReplies.view().counts,
        });
      }
      return sendJson(res, 400, { error: `unknown held-reply action: ${action}`, code: "held-action" });
    }

    // A session outlives the panel's job store: the conversation lives in the gateway, so a reset
    // store (or a ✕) leaves the row still saying "Hermes session open here but idle" with nothing to
    // click. These turn that claim into a list, and put ONE back on the board when the reader picks
    // it — never automatically, because a tree accumulates every session ever run in it and the
    // board must not refill with all of them at once.
    if (route === "/api/thinking" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      if (!thread) return sendJson(res, 400, { error: "thread is required" });
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to"));
      // `error` rides along so the card can tell "the store could not be read" from "this turn recorded nothing":
      // an empty `blocks` on a failed read would blank a live block that has text (see lib/thinking.js). The read
      // itself runs in the SQLite worker (lib/activity.js): DatabaseSync blocks the HTTP loop, and this route is
      // polled once a second per live reasoning card.
      let read;
      try {
        read = await hermesStoreRead("thinking", path.join(hermesHome(), "state.db"), {
          sessionId: thread,
          from: Number.isFinite(from) ? from : null,
          to: Number.isFinite(to) && to > 0 ? to : null,
        });
      } catch (e) {
        read = { blocks: [], error: String(e?.message || e) };
      }
      return sendJson(res, 200, { thread, blocks: read?.blocks || [], error: read?.error || null });
    }

    if (route === "/api/tool-results" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      const tool = String(url.searchParams.get("tool") || "").trim();
      const from = Number(url.searchParams.get("from")) || 0;
      const to = Number(url.searchParams.get("to")) || 0;
      // How many results the console is about to draw: a burst of six calls needs six, not a default of eight
      // that silently stops halfway through a longer run.
      const limit = Math.max(1, Math.min(60, Number(url.searchParams.get("n")) || 20));
      // One row, exactly as stored, for the console's fold: `row` picks which of the turn's results (the order the
      // console paired them in) and `full=1` lifts the store reader's own 6,000-character display cap. Without
      // them this is the array the burst pairing reads; with them it is the whole text behind one folded result.
      const rowParam = url.searchParams.get("row");
      const index = rowParam === null ? null : Math.max(0, Number(rowParam) || 0);
      const full = url.searchParams.get("full") === "1";
      if (!thread || !tool) return sendJson(res, 400, { error: "thread and tool are required" });
      // `full=1` reads the row exactly as it was stored (maxChars 0 = no cap); without it the store reader's own
      // 6,000-character display cap applies to every row of the array. The read runs in the SQLite worker: this
      // route is polled for every open tool group and DatabaseSync blocks the HTTP loop.
      let results = [];
      try {
        results = await hermesStoreRead("tool-results", path.join(hermesHome(), "state.db"), {
          sessionId: thread, tool, from, to, limit, index,
          ...(full ? { maxChars: 0 } : {}),
        });
      } catch {
        // a store the worker cannot open is an empty fold, not a 500 on a poll (the console keeps its preview)
      }
      return sendJson(res, 200, { thread, tool, results: Array.isArray(results) ? results : [] });
    }

    if (route === "/api/subagents/collect" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      if (!thread) return sendJson(res, 400, { error: "thread is required" });
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to"));
      const out = collectPrompt(thread, {
        dbPath: path.join(hermesHome(), "state.db"),
        from: Number.isFinite(from) ? from : 0,
        to: Number.isFinite(to) ? to : 0,
      });
      if (!out) return sendJson(res, 404, { error: "could not read that session's subagents" });
      return sendJson(res, 200, out);
    }

    if (route === "/api/subagents/console" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const session = String(url.searchParams.get("session") || "").trim();
      if (!session) return sendJson(res, 400, { error: "session is required" });
      const out = childTranscript(session, { dbPath: path.join(hermesHome(), "state.db") });
      if (!out) return sendJson(res, 404, { error: "no such session" });
      return sendJson(res, 200, out);
    }

    // The calls behind a "+ N commands" batch. The run stream only carries the gateway's summary of a parallel
    // batch; each call and its arguments are in the session transcript, so they are read back on demand - only
    // when the reader actually asks what the other commands were.
    if (route === "/api/tool-calls" && req.method === "GET") {
      // Same rule as the child-console read: this returns transcript text, so it is behind the panel token when one
      // is configured.
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      const tool = String(url.searchParams.get("tool") || "").trim();
      const limit = Math.max(1, Math.min(20, Number(url.searchParams.get("n")) || 8));
      // "+ 3 commands" is four calls: the count is how the right batch is found among the session's messages.
      const want = Math.max(0, Math.min(40, Number(url.searchParams.get("want")) || 0));
      // The turn's start, in ms: the batch belongs to that turn, not to whichever one ran most recently. `first` is
      // the call the summary printed, which pins the search to this batch inside the turn.
      const sinceMs = Number(url.searchParams.get("since")) || 0;
      const first = String(url.searchParams.get("first") || "").slice(0, 120);
      if (!thread || !tool) return sendJson(res, 400, { error: "thread and tool are required" });
      const job = jobs.firstOfThread(thread);
      const sessionId = job && job.sessionId;
      if (!sessionId) return sendJson(res, 404, { error: `no session recorded for ${thread}`, calls: [] });
      const { recentToolCalls } = await import("./lib/tool-calls.js");
      const calls = recentToolCalls({
        dbPath: path.join(hermesHome(), "state.db"),
        sessionId,
        tool,
        limit,
        want,
        first,
        // Whole seconds, with a minute of slack: a turn's first message can be written a moment before the panel's
        // own startedAt stamp.
        since: sinceMs ? Math.max(0, Math.floor(sinceMs / 1000) - 60) : 0,
      });
      return sendJson(res, 200, { thread, session: sessionId, tool, calls });
    }

    if (route === "/api/subagents" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const thread = String(url.searchParams.get("thread") || "").trim();
      // Children the run delegated: their sessions, their state and the last thing each one did. Polled while a
      // card is working, because the gateway does not put a child's work on the parent's event stream.
      const dbPath = path.join(hermesHome(), "state.db");
      return thread
        ? sendJson(res, 200, { thread, subagents: subagentsFor(thread, { dbPath }) })
        : sendJson(res, 200, { roster: subagentRoster({ dbPath }) });
    }

    if (route === "/api/sessions" && req.method === "GET") {
      const target = cleanPath(url.searchParams.get("path"));
      if (!target) return sendJson(res, 400, { error: "path is required" });
      const mine = await sessionsForRow(target);
      const onBoard = new Set(jobs.list().map((j) => j.thread));
      return sendJson(res, 200, {
        path: target,
        sessions: mine.map((s) => ({
          id: s.id,
          title: s.title || null,
          matched: s.matched || null,
          lastActivityAt: s.lastActivityAt || null,
          onBoard: onBoard.has(s.id),
        })),
      });
    }

    if (route === "/api/sessions/revive" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const sessionId = String(body.sessionId || "").trim();
      const target = cleanPath(body.path);
      if (!sessionId) return sendJson(res, 400, { error: "sessionId is required" });
      if (!target) return sendJson(res, 400, { error: "path is required" });
      // Never take the pair on trust: the session must be one the store attributes to THIS row, or a
      // stale tab could file any conversation anywhere on the board.
      const mine = await sessionsForRow(target);
      const session = mine.find((s) => s.id === sessionId);
      if (!session) return sendJson(res, 404, { error: `no open session ${sessionId} in ${target}` });
      if (jobs.firstOfThread(sessionId)) return sendJson(res, 409, { error: "that session already has a card on the board" });
      // The last exchange, so the revived card reads as the conversation it brings back.
      const tail = await hermesSessionTail(sessionId, 2, { profile: session.profile || null }).catch(() => []);
      const owner = registry.projects
        .filter((p) => {
          const b = normPathKey(p.path);
          const t = normPathKey(target);
          return t === b || t.startsWith(`${b}/`);
        })
        .sort((a, b) => normPathKey(b.path).length - normPathKey(a.path).length)[0] || null;
      const out = jobs.revive({
        thread: sessionId,
        ownerPath: target,
        projectPath: owner ? owner.path : null,
        cwd: target,
        title: session.title || null,
        // The card is dated by the conversation, not by the click: "last active 40m ago" is the
        // useful fact about a session that was idle before the reader revived it.
        at: session.lastActivityAt || null,
        tail,
      });
      if (!out.ok) return sendJson(res, 409, out);
      log(`revived session ${sessionId} under ${target}`);
      return sendJson(res, 200, out);
    }

    // The reader opened a project section. That is a promotion signal in its own right (lib/tiers.js): an old
    // repo is re-probed once and its rows re-read, instead of waiting for its next hourly slice. The read runs in
    // the background (the page repaints from the SSE row frames), so this answers at once with whether one began.
    if (route === "/api/project/open" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const name = String(body.project || "").trim();
      const project = (registry?.projects || []).find((p) => p.name === name);
      if (!project) return sendJson(res, 404, { error: `no project called '${name}'` });
      const tier = scheduler.projectTier(project);
      if (tier === "recent") return sendJson(res, 200, { ok: true, project: name, tier, promoting: false });
      // THE PROMOTION'S ROWS REACH THE FRAME THE NEXT READ ANSWERS (queue row 1413). `openProject` re-probes the repo
      // and re-reads every one of its rows, and each of those writes only bumps the snapshot's generation: a bare
      // broadcast leaves the last built text answerable as the read's stale-while answer, so a GET /api/state taken the
      // moment the promotion lands still draws the project with the rows it had before the reader opened it - none at
      // all, for a repo nothing had read yet. That is the same hole row 1384 closed for the push setters, one write
      // class over. Dropping the text when the promotion reports one leaves the read after it a text that carries those
      // rows: the armed commit builds it on the promotion's own turn (server.js commitSnapshotText).
      void scheduler
        .openProject(name)
        .then((out) => {
          if (out?.promoted) dropBoardText();
        })
        .catch((e) => log(`tier: opening ${name} failed: ${String((e && e.message) || e)}`));
      return sendJson(res, 200, { ok: true, project: name, tier, promoting: true });
    }

    if (route === "/api/refresh" && req.method === "POST") {
      // Every POST goes through authorised(): with the panel reachable off this machine, "this route
      // forgot to check" is not a thing the next route should be able to repeat. Loopback is exempt, so
      // the local board is unaffected.
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      await scheduler.fastPass();
      return sendJson(res, 200, { ok: true });
    }

    // Which project sections the page can see right now. Sent when the set changes and as a heartbeat; in
    // scanMode "visible" it is what the scheduler reads instead of the whole fleet. It writes the scheduler's
    // visible set, so it is a write like any other: a route does not get to decide that the panel token does
    // not apply to it.
    if (route === "/api/visible" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const known = new Set(registry.projects.map((p) => p.name));
      const names = (Array.isArray(body.projects) ? body.projects : [])
        .map((n) => String(n || "").trim())
        .filter((n) => known.has(n));
      scheduler.noteVisible(names);
      return sendJson(res, 200, { ok: true, visible: names.length, mode: config.scanMode });
    }

    // Open a link from an agent's console in the OS default browser. Only http(s) gets through, and the
    // URL is handed to the opener as a single argv element: no shell, no `cmd.exe /c start`, so a query
    // string cannot become a second command. See lib/open-url.js for what that cost before.
    if (route === "/api/open-url" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const { url, error } = safeUrl(body.url);
      if (!url) return sendJson(res, 400, { error });
      const { bin, args } = openerFor(url);
      try {
        // Detached: the browser outlives this request, and its exit code says nothing about whether a
        // page opened. A spawn failure is the only failure this route can honestly report.
        const child = spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", (e) => log(`could not open ${url}: ${String((e && e.message) || e)}`));
        child.unref();
      } catch (e) {
        return sendJson(res, 500, { error: String((e && e.message) || e) });
      }
      return sendJson(res, 200, { ok: true, url });
    }

    // A clarify card's FILE link: open one local file in the browser this machine is REGISTERED to use for a web
    // page, and name that browser to the page so the card can say whose window it will appear in. Never a hard-coded
    // Chrome: the ladder is lib/open-url.js's (HKCU UrlAssociations -> rundll32 url.dll,FileProtocolHandler ->
    // explorer.exe), the same one a delivered file goes through, so a machine with no Chrome, or with Edge as its
    // default, behaves the same way here as it does for a deliverable.
    //
    // GET answers the NAME and nothing else (no launch): the page asks once at boot, and the answer is cached for a
    // minute because a registry read is a subprocess and the card asks on every paint.
    if (route === "/api/open-file" && req.method === "GET") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const found = await defaultBrowserName();
      return sendJson(res, 200, { browser: found.browser, progId: found.progId, bin: found.bin });
    }
    if (route === "/api/open-file" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const raw = String(body.path || "").trim();
      if (!raw) return sendJson(res, 400, { error: "no path to open" });
      // A path from a question is relative to SOMETHING, and the panel is not the something: the CARD carries the
      // asking turn's own tree as `base` (lib/jobs.js writes it on the question record and public/app.js posts it
      // back). An absolute path is taken as given; a relative one with no base is refused rather than guessed,
      // because a guess can open a file from the wrong tree - measured on a real card, where `docs/reports/x.html`
      // was looked for in the project's checkout while the run that asked sat in one of its worktrees.
      const base = String(body.base || "").trim();
      const resolved = resolveFileTarget(raw, base);
      if (resolved.error) return sendJson(res, 400, { error: resolved.error });
      const target = resolved.path;
      const info = await stat(target).catch(() => null);
      if (!info || !info.isFile()) {
        const where = path.isAbsolute(raw) ? "" : ` - ${raw} is relative, so it was resolved against ${base}`;
        return sendJson(res, 404, { error: `no such file: ${target}${where}` });
      }
      // NO ROOTS GATE, by the reader's own instruction. This route used to open a file only inside an open project,
      // the panel's own checkout or one of the two scratch roots, and the reader hit that refusal on a report he had
      // asked for: his file under .wag/reports was drawn as an anchor, the click came back 403 "outside every project
      // and every scratch root". He owns this machine and wants any local file a question names to open, wherever it
      // was written, so the boundary is gone and this request path walks no roots. Every guard that is about the
      // REQUEST rather than the file's home stays exactly as it was: the token above, the base rule for a relative
      // path, and the 404 below. The five minute reuse book mark below that is untouched too, so a second click on a
      // file already on screen still answers "reused" instead of dressing a remembered launcher up as a new one.
      const opened = await openFileWith(target, { spawn, log });
      if (!opened.ok) {
        return sendJson(res, 500, { error: `could not open ${path.basename(target)}: ${opened.error || "no launcher started"}` });
      }
      // A second click on the same file inside five minutes is no longer a silent reuse: lib/open-url.js raises the
      // window that already shows the file (`open: "focus"`), and only when no window can be raised does it launch the
      // URL again (`open: "reopen"`). A first open is `open: "launch"`. The shape keeps `reused`, `opened` and `ageMs`
      // - they are what told the card the file was already up - and `focus`/`focusWhy` say what the desktop did.
      return sendJson(res, 200, {
        ok: true,
        path: target,
        // launch | focus | reopen: which of the three happened, in the route's own word.
        open: opened.open,
        opener: path.basename(opened.bin),
        via: opened.via,
        progId: opened.progId || null,
        fallback: opened.fallback,
        url: opened.url,
        bytes: info.size,
        reused: opened.reused === true,
        opened: opened.opened === true,
        ageMs: opened.ageMs ?? 0,
        focus: opened.focus || "none",
        focusWhy: opened.focusWhy || "",
      });
    }

    // "The reader has seen the list up to `seq`" — the ONE watermark, and the only write the badge needs. The
    // popover's open and the badge's dismiss both POST here, so there is one mechanism and two doors. `seq` comes
    // from the page but only ever names a row the store already has: the store clamps it to its newest `seq`, refuses
    // a non-integer, and only moves the watermark forward. The answer is the watermark plus what is left, so a page
    // paints from the POST without a second GET.
    if (route === "/api/deliverables/seen" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      // `scope` names WHICH list the reader has now seen: the board (the default, the header's watermark), a
      // session, a task line or a wave head. The store keeps one mark per scope, so a task's open cannot clear the
      // wave aggregate or the badge. An unknown scope is a 400 with the store's own sentence.
      const seen = deliverables.markSeen(body.seq, { scope: body.scope ?? null });
      if (seen.error) return sendJson(res, 400, { error: seen.error });
      return sendJson(res, 200, {
        ok: true,
        scope: seen.scope,
        seq: seen.seq,
        seenSeq: seen.seenSeq,
        seenAt: seen.seenAt,
        scopes: seen.scopes,
        unseenCount: seen.unseenCount,
        moved: seen.moved,
      });
    }

    // The reader's x on a DELIVERED row: forget the row, never the file. `seq` names a row the store already has,
    // and the store does the forgetting; this route never touches a path, so a stray string cannot delete a file.
    // The two refusals are the store's own sentences: a seq that is not an integer (400) and one the list no longer
    // carries (404). A write that could not land is a 500 and says the row is only forgotten here.
    if (route === "/api/deliverables/forget" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const out = deliverables.forget(body.seq);
      if (out.error && !out.removed) return sendJson(res, out.why === "gone" ? 404 : 400, { error: out.error });
      if (out.error) {
        return sendJson(res, 500, {
          error: `the row was forgotten here but the list could not be written: ${out.error}`,
          kept: out.kept,
        });
      }
      return sendJson(res, 200, {
        ok: true,
        forgotten: { seq: out.removed.seq, kind: out.removed.kind, target: out.removed.target, title: out.removed.title },
        kept: out.kept,
      });
    }

    // Open ONE recorded deliverable, by the `seq` the page sent back and nothing else. The target comes out of the
    // store — never out of the request — so a stray string from a page cannot launch an arbitrary file, which is the
    // same rule the artifact delete below follows. The token is passed to `authorised`, not omitted: the one-argument
    // form refuses every off-machine write even when the request carries a correct `x-panel-token`, so a reader on
    // another machine got a 403 that read like a bad token (the review's M1).
    if (route === "/api/deliverables/open" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const entry = deliverables.get(body.seq);
      if (!entry) {
        const asked = body.seq === undefined || body.seq === null || String(body.seq).trim() === "" ? "" : ` ${body.seq}`;
        return sendJson(res, 404, {
          error: `no deliverable${asked} on this panel — the list was pruned, or this page is older than the store`,
        });
      }
      // Detached, exactly like /api/open-url: neither explorer.exe nor a detached Chrome reports an exit code that
      // means anything, so the route answers from the spawn and not from the child.
      const launch = (bin, args) => {
        const child = spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", (e) => log(`could not open deliverable ${entry.seq} (${entry.target}): ${String((e && e.message) || e)}`));
        child.unref();
      };
      const href = deliverableHref(entry);

      if (entry.kind === "link") {
        // A link has a URL, so the reader's own browser opens it and this route launches nothing: the page opens the
        // tab in the click, which is the only way a popup is not blocked. What comes back is the URL — never a
        // guess about whether it answers, because the panel does not fetch a URL on the reader's behalf.
        if (!href) {
          return sendJson(res, 400, {
            error: `only http(s) links can be opened — “${oneLine(entry.target, 120)}” is not one`,
          });
        }
        if (body.mode !== "launch") {
          return sendJson(res, 200, { ok: true, kind: "link", target: entry.target, open: "tab", url: href });
        }
        // The page's tab was blocked (a host that refuses target=_blank). Chrome when this machine has one, the OS
        // default browser when it does not: a missing Chrome must never become a missing deliverable. This is the one
        // case the panel still launches a browser for a link, and `href` above has already proved it is an http(s)
        // URL — what is handed over is a URL, not a command line.
        try {
          const found = chromeFor(entry.target);
          const { bin, args } = found || openerFor(entry.target);
          launch(bin, args);
          return sendJson(res, 200, { ok: true, kind: "link", target: entry.target, open: "launch", opener: path.basename(bin), chrome: Boolean(found) });
        } catch (e) {
          return sendJson(res, 500, { error: String((e && e.message) || e) });
        }
      }

      // A file or an image, judged by what the filesystem says NOW and in this order: gone, then not-a-file, then
      // outside the repo, then whether the panel has a URL for it. Every one of those is a refusal the card states,
      // so none of them may launch anything first.
      const info = await stat(entry.target).catch(() => null);
      if (!info) {
        // What was recorded is what is opened: the store's own absolute path. A file that has since been moved or
        // deleted stamps `missingAt` (so the row says `gone` on the next read) and answers 404 with the sentence that
        // says when it was last seen.
        deliverables.markMissing(entry.seq);
        return sendJson(res, 404, {
          error: `no such file: ${entry.target} — it was there when ${entry.agent || "an agent"} delivered it (${entry.at}); it has since been moved or deleted`,
        });
      }
      if (!info.isFile()) {
        // NOT markMissing: a directory is not a file that vanished. Stamping it `gone` hid a real folder behind a
        // dead row (measured: the row said `gone` for a directory that was there the whole time).
        return sendJson(res, 400, {
          error: `that is a directory, not a file: ${entry.target} — the panel opens files and links, not folders`,
        });
      }
      deliverables.clearMissing(entry.seq); // a restored file is not `gone` any more
      if (href) {
        // The panel serves this file, so it has a URL and the browser opens it in a tab. What the panel serves of its
        // own public/ is not a path the boundary below is holding back; the page normally opens it straight from the
        // list's `href`, and this answer is for a caller that asked. It spawns nothing.
        return sendJson(res, 200, { ok: true, kind: entry.kind, target: entry.target, open: "tab", url: href, bytes: info.size });
      }
      // Everything else is a file on disk, and the panel opens one only inside an allowed root. THE TREE THAT
      // DELIVERED IT is the first, exactly as before; THE PANEL'S OWN DATA DIRECTORY is the second, and it is the one
      // this route was missing: an assistant writes its report under ~/.wag (there is no repo there), the store can
      // hold that row and the popup can draw it, but no repository contains it - so every Open answered 403 and the
      // report the reader asked for could not be opened from the popup at all. A row written through
      // `Deliverables.append` also carries the root that admitted it (`entry.root`), so a file under a run's tree is
      // still opened by the row that named that tree, never by a wider boundary than the one that accepted it.
      const roots = [deliverableRepoRoot(entry), entry.root, config.dataDir]
        .filter((r) => typeof r === "string" && r.trim())
        .map((r) => path.resolve(r));
      if (!rootAdmitting(entry.target, roots)) {
        return sendJson(res, 403, {
          error: `outside the allowed roots: ${entry.target} - a deliverable is the file an agent put in its own tree or under the panel's data directory (${roots.join(", ")})`,
        });
      }
      // A CHECK ANSWERS WITHOUT OPENING. The link branch above already answers a descriptor instead of launching
      // unless the page asks for `mode: "launch"`; this is the same shape for a file, so a test (or a page) can ask
      // what this row's Open would do - which root admits it - without a browser window being thrown at the reader.
      if (body.mode === "check") {
        const root = rootAdmitting(entry.target, roots);
        return sendJson(res, 200, { ok: true, kind: entry.kind, target: entry.target, open: "launch", root, bytes: info.size });
      }
      // No URL: the browser cannot render it from the panel's own root, so the file goes to the browser THIS machine
      // is registered to use for a web page, handed a file:/// URL as one argv element. rundll32 and explorer.exe sit
      // behind it in that order (lib/open-url.js `fileOpenerLadder` says why explorer.exe alone did not work: the
      // store's forward-slash path made it exit 1 and open nothing). The answer names the launcher that actually
      // started and how far down the ladder it was, so the card can say which browser took the file.
      //
      // A repeat inside five minutes is no longer a silent reuse: lib/open-url.js raises the window that already shows
      // the file (`open: "focus"`), and only when no window can be raised does it launch the URL again
      // (`open: "reopen"`). A first open is `open: "launch"`. All three keep `opened`, `reused`, `ageMs`, `opener`
      // and `via`, so an older page reads the shape it always read, and `focus`/`focusWhy` say what the desktop did.
      const opened = await openFileWith(entry.target, { spawn, log });
      if (!opened.ok) {
        return sendJson(res, 500, {
          error: `could not open ${path.basename(entry.target)}: ${opened.error || "no launcher started"}`,
        });
      }
      return sendJson(res, 200, {
        ok: true,
        kind: entry.kind,
        target: entry.target,
        // launch | focus | reopen: which of the three happened, in the route's own word.
        open: opened.open,
        opener: path.basename(opened.bin),
        via: opened.via,
        progId: opened.progId || null,
        fallback: opened.fallback,
        url: opened.url,
        bytes: info.size,
        reused: opened.reused === true,
        opened: opened.opened === true,
        ageMs: opened.ageMs ?? 0,
        focus: opened.focus || "none",
        focusWhy: opened.focusWhy || "",
      });
    }

    // Remove a worktree from the board: the directory goes to the Windows Recycle Bin (recoverable), then git's
    // own bookkeeping is pruned. Never the project's own checkout, never a tree with a live agent, never a locked
    // tree. The act itself is lib/worktree-remove.js, because the answer a CHECKING agent gives (LANDED: YES) ends in
    // the same removal and has to pass through the same guards - the lock, the live-agent check and what git still
    // lists are enforced there, so a second caller cannot arrive one guard short of this one.
    if (route === "/api/worktree/delete" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const projectName = String(body.project || "").trim();
      const target = path.resolve(String(body.path || "").trim());
      const project = scheduler.getProjects().find((p) => p.name === projectName);
      if (!project) return sendJson(res, 404, { error: `unknown project: ${projectName}` });
      const row = scheduler.store.rowsFor(projectName).find((r) => path.resolve(r.path) === target);
      if (!row) return sendJson(res, 404, { error: `not a worktree row of ${projectName}: ${target}` });
      const out = await deleteWorktreeRow({ project, row, target, jobs, locks, onLog: log, leftoversFile: removalLedgerFile });
      if (!out.ok) {
        // The path and the error, always: a board told only "could not remove the worktree" cannot say WHICH tree is
        // still on disk, and the reader has to go looking for it.
        return sendJson(res, out.status || 500, {
          error: out.error,
          path: out.path || row.path,
          attempts: out.attempts,
          step: out.step,
          lock: out.lock || undefined,
        });
      }
      // Drop by the path the STORE knows, not by `path.resolve(target)`: rows are keyed by the scanned path with
      // forward slashes, so a resolved Windows path is a different key and the row survived its own deletion.
      scheduler.store.dropRow(projectName, row.path);
      // A cleanup drop carries the proof that lets the branch go as well: archive its tip under refs/archive/ and
      // delete the local head by compare-and-set. The row's x stays tree-only (no `cleanup` flag).
      let branchCleanup = null;
      if (body.cleanup === true && row.branch) {
        const repoDir = String(project.path || "").trim();
        if (repoDir) {
          try {
            branchCleanup = await archiveAndDeleteBranch({ repo: repoDir, branch: row.branch, onLog: log });
          } catch (e) {
            branchCleanup = { ok: false, deleted: false, ref: "", error: String((e && e.message) || e) };
          }
          if (branchCleanup && branchCleanup.error) log(`cleanup: ${projectName}: ${branchCleanup.error}`);
        }
      }
      // A snapshot only refreshes the rows it carries - it never retracts one - so the removal needs its own event
      // or the row sits on every open board for a worktree that no longer exists.
      broadcast({ type: "drop", project: projectName, path: row.path });
      broadcastSnapshot();
      return sendJson(res, 200, branchCleanup ? { ...out, branchCleanup } : out);
    }

    // The same pass on demand, so an orphan can be taken without a bounce: `{ dryRun: true }` is the default and
    // names what would go, `{ dryRun: false }` removes what the guards allow. One project by name, or every project
    // on the board when the body names none. The guards are lib/cleanup-run.js's (registered is untouchable, an
    // unmerged branch keeps its folder, a non-worktree folder is reported), and the act is the board's own remover.
    if (route === "/api/worktree/sweep-orphans" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const dryRun = body?.dryRun !== false;
      const wanted = String(body?.project || "").trim();
      const projects = scheduler.getProjects();
      const chosen = wanted ? projects.filter((p) => p.name === wanted) : projects;
      if (!chosen.length) return sendJson(res, 404, { error: `unknown project: ${wanted}` });
      const out = await sweepOrphanWorktrees({
        projects: chosen,
        jobs,
        locks,
        removeTree: removeTreeWithLedger,
        leftoversFile: removalLedgerFile,
        onLog: log,
        platform: process.env.WTGUI_TEST_PLATFORM || process.platform,
        dryRun,
      });
      // A removed row is gone from the board, and a snapshot never retracts one: the event is what repaints, exactly
      // as POST /api/worktree/delete does for a single tree. The project is the one whose own pass removed it, never
      // the request's (a sweep of every project has no name to borrow).
      for (const p of out.projects) {
        for (const tree of p.removed || []) broadcast({ type: "drop", project: p.project, path: tree });
      }
      if (out.removed.length) broadcastSnapshot();
      return sendJson(res, 200, { ...out, line: orphanSweepLine(out) });
    }

    // Open a file an agent produced for the reader. Not a URL: a real path, opened in an editor.
    if (route === "/api/open-path" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const target = path.resolve(String(body.path || "").trim());
      const info = await stat(target).catch(() => null);
      if (!info || !info.isFile()) return sendJson(res, 404, { error: `no such file: ${target}` });
      const [bin, args] = await editorFor(target);
      try {
        // Detached, and no waiting: an editor stays open until the reader closes it, so an execFile
        // callback would hold this response (and the browser) hostage for the whole editing session.
        // windowsHide belongs with detached: a detached child is the one Windows gives its own console,
        // so leaving it out here is a console window appearing next to the editor (and off a .cmd shim,
        // the cmd.exe that hosts it).
        const child = spawn(bin, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", () => {});
        child.unref();
      } catch (e) {
        return sendJson(res, 500, { error: String((e && e.message) || e) });
      }
      return sendJson(res, 200, { ok: true, path: target, editor: path.basename(bin) });
    }

    // One worktree, read now — the next-read ring on a row is a button. Refused while that row is
    // already being read: two scans of one worktree at once is exactly what the pool prevents.
    //
    // `reconcile: true` is the row's own ⟳, and asks for the same read ONE DEPTH DEEPER: the tree is read with the
    // network answers (heads, PRs, upstreams), then its TODO list is reconciled against the commits the branch now
    // carries and the files those commits touched (a PROPOSAL beside the list, never a close), its description is
    // re-derived only when that is empty or demonstrably stale, and one journal line per action is kept with the row.
    // One route with two depths, not a second refresh endpoint: the ring's cheap read is untouched, and there is
    // nothing here for a later change to keep in step.
    if (route === "/api/refresh/row" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const projectName = String(body.project || "").trim();
      const rowPath = String(body.path || "").trim();
      const project = scheduler.getProjects().find((p) => p.name === projectName);
      if (!project) return sendJson(res, 404, { error: `unknown project: ${projectName}` });
      const row = scheduler.store.rowsFor(projectName).find((r) => r.path === rowPath);
      if (!row) return sendJson(res, 404, { error: `unknown row: ${rowPath}` });
      if (scheduler.pool.isBusy(rowPath)) return sendJson(res, 409, { error: "that row is already being read" });
      const reconcile = Boolean(body.reconcile);
      // The facts BEFORE the read: what moved is the whole point of the reconcile's answer, and `putRow` replaces
      // the row object, so nothing here can be read afterwards.
      const before = reconcile
        ? {
            verdict: row.verdict,
            ahead: row.ahead,
            behind: row.behind,
            dirty: row.dirty,
            untracked: row.untracked,
            cherryPlus: row.cherryPlus,
            cherryMinus: row.cherryMinus,
            head: row.head,
            branch: row.branch,
            pr: row.pr ? { number: row.pr.number, state: row.pr.state } : null,
          }
        : null;
      // Claim the slot, or the timer will scan it again the moment this finishes.
      scheduler.lastFast.set(`${projectName}::${rowPath}`, Date.now());
      if (!reconcile) {
        const merged = await scheduler.scanOne(project, rowPath, "full");
        return sendJson(res, 200, { ok: true, row: merged });
      }
      const after = await scheduler.fullScan(project, rowPath);
      if (!after) return sendJson(res, 409, { error: "that row could not be read just now — try again" });

      const lines = [];
      // (1) MERGE STATE — one line per fact that actually moved.
      const delta = mergeDelta(before, after);
      lines.push(...(delta.length ? delta : ["re-read, nothing moved"]));

      // What the tree now holds, read once: the commits off the base and the files they touched. Both halves of the
      // TODO reconcile want it, and the description's staleness test reads the same subjects.
      const base = after.baseRef || project.mainBranch || null;
      let tree = { commits: [], subjects: [], touched: [] };
      if (base) {
        const gitlog = await gitIn(after.path, ["log", "--name-only", "--format=%h %s", "-60", `${base}..HEAD`], 20_000);
        if (gitlog.ok) tree = parseCommitFiles(gitlog.out);
      }

      // (2) TODO — propose closures from the commits and from the files those commits touched. Nothing is applied:
      // the proposal rides on the list (`row.todo.proposal`) and the row's badge says how many items look closed.
      let proposed = { ok: false, changed: false, proposals: [] };
      const list = todos.forRow(project.name, after.path, { journal: 0 });
      if (list?.items?.length) {
        const proposals = todoProposals({ items: list.items, subjects: tree.subjects, touchedFiles: tree.touched });
        proposed = todos.propose({ project: project.name, path: after.path, proposals, by: "panel" });
        lines.push(
          proposals.length
            ? `TODO ${proposals.length} item${proposals.length === 1 ? "" : "s"} look closed — nothing marked done (${proposals.map((p) => `#${p.id}`).join(" ")})`
            : "TODO no open item is named by this tree's commits or touched files",
        );
      } else {
        lines.push("TODO nothing written down for this tree — nothing to reconcile");
      }

      // (3) DESCRIPTION — lib/descriptions.js owns the text and the "never overwrite the reader's" rule; this asks it
      // to re-derive from the earliest run still in the store, and it writes only if the record is missing or
      // demonstrably stale against the commits above.
      const desc = descriptions.refreshTree({ project: project.name, path: after.path, branch: after.branch, commits: tree.subjects });
      lines.push(`description ${desc.wrote ? `re-derived — ${desc.why}` : desc.why}`);

      // (4) THE AGENT PASS — offered, started or refused. `off|ask|auto`, defaulting to `ask`; a mismatch is what makes
      // it worth an agent at all, and a live run already holding the tree is a refusal rather than a second worker.
      const mode = normaliseRefreshAgent(body.refreshAgent);
      const mismatch = delta.length > 0 || proposed.proposals.length > 0 || Boolean(desc.stale) || desc.wrote;
      const busy = liveRunIn(jobs.list(), after.path, { isLive: isLiveJobStatus });
      const agent = { mode, mismatch, offered: false, started: null, refused: null };
      if (mode === "off") lines.push("agent pass off (setting: off) — the cheap pass is all this refresh does");
      else if (!mismatch) lines.push("agent pass not needed — the cheap pass found nothing to double-check");
      else if (busy) {
        agent.refused = `an agent is running in that worktree (${busy.id})`;
        lines.push(`agent pass refused — ${agent.refused}`);
      } else if (mode === "auto") {
        const started = await startRowRefreshAgent(project, after, delta);
        if (started.ok) {
          agent.started = { id: started.job.id, thread: started.job.thread || null };
          lines.push(`agent started in this worktree — ${started.job.thread || started.job.id} (setting: auto)`);
        } else {
          agent.refused = started.error;
          lines.push(`agent pass could not start — ${started.error}`);
        }
      } else {
        agent.offered = true;
        lines.push("agent pass offered — one card under the row starts it (setting: ask)");
      }

      // (5) JOURNAL — one line per action, kept with the row and shipped back with it.
      const rowKey = store.rowKey(project.name, after.path);
      refreshLog.append({ key: rowKey, project: project.name, path: after.path, lines });

      // The row as the page should draw it now: the store's own row plus the things that ride with the snapshot.
      const out = { ...after };
      const todoNow = todos.forRow(project.name, after.path);
      if (todoNow) out.todo = todoNow;
      else delete out.todo;
      const descRec = descriptions.descriptions.forTree({ project: project.name, path: after.path, branch: after.branch });
      if (descRec?.text) out.description = { text: descRec.text, from: descRec.from || null, at: descRec.at || null, by: descRec.by || null };
      else delete out.description;
      out.refreshJournal = refreshLog.recent(rowKey, REFRESH_LINES_SHOWN);
      // THE ROW THIS CLICK WROTE IS IN THE FRAME THE NEXT READ ANSWERS (queue row 1413). The journal, the re-read facts
      // and the proposal all ride the row frame below, and a bare broadcast only marks the board's text due: /api/state
      // taken right after the click answered the text built before it, so the row's own refreshJournal was missing from
      // the snapshot while the route's answer carried it (test/refresh-row-route.test.js, "the snapshot carries them
      // too"). Same drop a save makes, for the same reason (queue rows 1358, 1365 and 1384). The CHEAP depth above is
      // left alone on purpose: it is the next-read ring's read, it answers its row and nothing else, and a board build
      // per ring press is the cost row 1358 exists to avoid.
      dropBoardText();
      // Every open board agrees with the click, not only the tab that made it.
      broadcast({ type: "row", project: project.name, row: rowExtras(project.name, out), changed: true });

      log(`row reconcile: ${project.name} ${after.path} — ${lines.join(" · ")}`);
      return sendJson(res, 200, {
        ok: true,
        project: project.name,
        path: after.path,
        row: out,
        journal: lines,
        changed: delta.length > 0,
        mismatch,
        todo: { proposals: proposed.proposals || [], changed: Boolean(proposed.changed), ok: Boolean(proposed.ok) },
        description: { wrote: Boolean(desc.wrote), why: desc.why, stale: Boolean(desc.stale), text: out.description?.text || null },
        agent,
      });
    }

    // The offer card's button: start the double-check agent the ⟳ offered. Not a refresh route — it spawns, which is
    // why it is its own path under the row it belongs to (the way /api/worktree/verify-landed is). It re-answers every
    // gate the reconcile did (the row is still there, nothing live holds the tree, the gateway is usable), so a card
    // that sat on the page for a minute cannot start a run in a tree that no longer needs one.
    if (route === "/api/refresh/row/agent" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.path || "").trim();
      if (!asked) return sendJson(res, 400, { error: "path is required" });
      const target = path.resolve(asked);
      const project = body.project ? scheduler.getProjects().find((p) => p.name === String(body.project).trim()) : null;
      const row =
        (project ? scheduler.store.rowsFor(project.name) : []).find((r) => path.resolve(r.path) === target) ||
        scheduler.getProjects().map((p) => scheduler.store.rowsFor(p.name).find((r) => path.resolve(r.path) === target)).find(Boolean);
      if (!row) return sendJson(res, 404, { error: `not a worktree row: ${target}` });
      const owner = project || scheduler.getProjects().find((p) => scheduler.store.rowsFor(p.name).includes(row));
      if (!owner) return sendJson(res, 404, { error: `no project owns ${target}` });
      const evidence = Array.isArray(body.evidence) ? body.evidence.map(String).slice(0, 8) : [];
      const started = await startRowRefreshAgent(owner, row, evidence);
      if (!started.ok) return sendJson(res, started.status || 400, { error: started.error });
      const rowKey = store.rowKey(owner.name, row.path);
      const say = `agent started in ${row.name} — ${started.job.thread || started.job.id}`;
      refreshLog.append({ key: rowKey, project: owner.name, path: row.path, lines: [say] });
      broadcastSnapshot();
      return sendJson(res, 202, { ok: true, job: started.job, say });
    }

    // The UNMERGED chip's button: start the merge agent for one worktree. The board's verdict is a scan behind and
    // a half-finished tree is the one thing that must never be merged, so every fact the button's enabled state
    // claims is re-read here, from git, before a run exists. The prompt is lib/merge-prompt.js (the script the agent
    // is held to); `dryRun` hands it back for a preview without starting anything.
    if (route === "/api/worktree/merge" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.path || "").trim();
      if (!asked) return sendJson(res, 400, { error: "path is required" });
      const worktree = path.resolve(asked);
      const info = await stat(worktree).catch(() => null);
      if (!info || !info.isDirectory()) return sendJson(res, 404, { error: `no such directory: ${worktree}` });
      // A worktree can live anywhere (`git worktree add ../tree`), so a path outside the project's own root is not an
      // error by itself: the row's project is the hint, and git's own worktree list is the proof that the hint is real.
      let project = spawnFeature.projectForPath(worktree) || registry.projects.find((p) => normPathKey(p.path) === normPathKey(worktree));
      let trees = project ? await worktreeList(project.path).catch(() => []) : [];
      if (!project) {
        const hinted = registry.projects.find((p) => p.name === String(body.project || "").trim());
        if (hinted) {
          const listed = await worktreeList(hinted.path).catch(() => []);
          if (listed.some((w) => normPathKey(w.path) === normPathKey(worktree))) {
            project = hinted;
            trees = listed;
          }
        }
      }
      if (!project) return sendJson(res, 400, { error: `${worktree} is not inside a known project, and is not one of its worktrees` });
      const base = String(project.mainBranch || "");
      if (!base) return sendJson(res, 400, { error: `${project.name} has no base branch (no main/master and no remote default) to merge into` });
      const remote = project.remote || null;
      const baseRef = remote ? `${remote}/${base}` : base;
      const row = await scanWorktree(worktree, { remoteRef: baseRef, mainBranch: base }, "fast");
      if (row.error) return sendJson(res, 400, { error: row.error });
      if (row.branch === base) return sendJson(res, 409, { error: `${path.basename(worktree)} is on ${base} itself — there is nothing to land` });
      if (row.ahead === null) return sendJson(res, 409, { error: `cannot count commits against ${baseRef} in this worktree — is the base ref there?` });
      if (row.ahead === 0) return sendJson(res, 409, { error: `${row.branch} has no commits off ${base} — nothing to land` });
      const dirty = Number(row.dirty) || 0;
      const untracked = Number(row.untracked) || 0;
      if (dirty || untracked) {
        return sendJson(res, 409, {
          error: `the tree is not clean (${dirty} modified, ${untracked} untracked) — commit or stash them first, so a merge cannot carry someone else's work`,
        });
      }
      const label = mergeLabel(base);
      // One merge agent per worktree: a second would race the first over the same base branch.
      const live = jobs
        .list()
        .find((j) => isLiveJobStatus(j.status) && normPathKey(jobTreePath(j)) === normPathKey(worktree) && String(j.label || "").startsWith("MERGING into "));
      if (live) return sendJson(res, 409, { error: `an agent is already merging this worktree (${live.label || live.thread})` });
      const list = await gitIn(worktree, ["log", "--oneline", "-20", `${baseRef}..HEAD`], 20000);
      const commitList = list.ok ? list.out.split("\n").filter(Boolean) : [];
      // Where the base branch is actually checked out — normally the project's own checkout, but the worktree list
      // read above is the only thing that knows, and merging into a branch that is checked out elsewhere needs that
      // directory.
      const root = (trees.find((w) => w.branch === base) || trees[0] || { path: project.path }).path;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      // The reader's lock goes into the agent's own script, not just into the board: a merge agent's last phase is
      // cleanup, and that is exactly where a locked tree must not be touched. The delete route refuses it too — this
      // is so the agent never tries and then reports a failure it cannot understand.
      const lock = locks.check({ project: project.name, path: worktree, branch: row.branch });
      const prompt = mergePrompt({
        project: project.name,
        worktree,
        root,
        branch: row.branch,
        base,
        remote,
        baseRef,
        ahead: row.ahead,
        commits: commitList,
        stamp,
        locked: lock.locked ? lock : null,
        panelPort: config.port,
        // Where this branch lands — the doctrine of the project's host (logs/hosts.json), not a shape chosen here. A
        // project with no mapping hands over null, and the prompt says so instead of inventing a PR.
        host: hosts.landing(project, { branch: row.branch }),
      });
      const thread = makeThreadName(`${label} ${project.name}`);
      const preview = { project: project.name, base, baseRef, remote, branch: row.branch, ahead: row.ahead, root, worktree: worktree.replace(/\\/g, "/"), label, thread, prompt, lock: lock.locked ? lock : null };
      if (body.dryRun) return sendJson(res, 200, { dryRun: true, ...preview });
      // The whole start, as its own function, because a local-only panel may have to PARK it on the reader's
      // permission box first and run it the moment they say yes. The one thing the merge agent does that touches
      // the world outside this box is PHASE 4's push, so that is the panel's own remote write and it asks first.
      const startMerge = async () => {
        const transport = await jobs.probe();
        if (!transport.reachable || !transport.capabilities?.runs) {
          return { status: 503, body: { error: gatewayRefusalText(transport, transport.url), ...preview, prompt: undefined } };
        }
        const top = await gitIn(worktree, ["rev-parse", "--show-toplevel"], 15000);
        const ownerPath = top.ok && top.out ? top.out : worktree;
        // `remoteWrite: "land"` is what tells lib/jobs.js this worker MAY push and names the landing step: the
        // merge prompt says so in every phase, and the brief line must not contradict it.
        const job = await jobs.create({ prompt, thread, cwd: worktree, existing: true, ownerPath, project: project.name, remoteWrite: "land", remote, baseBranch: base });
        // The card is named for the job it is doing before it draws: the label survives the thread for good, and it
        // is what the route above reads back to refuse a second merge agent in the same tree.
        jobs.setLabel(job.thread, label);
        if (job.status === "failed") return { status: 502, body: { error: job.error || "the run could not be started", job, ...preview, prompt: undefined } };
        log(`merge ${row.branch} -> ${base} in ${project.name}: job ${job.id} (${job.status})`);
        return { status: 202, body: { job, ...preview } };
      };
      // The MERGE flow asks under this project's two controls too: its last phase pushes the BASE branch, which is an
      // EXISTING branch, so the existing-branch control is the one that decides. `never` refuses the start outright
      // (no box), `always-ask` parks it, and allow/name-gate start it.
      const mergePush = resolvePushPermissions(project, config);
      const decision = remoteWrites.decision(worktree, policyForProject(project, config.remoteBranchPolicy), {
        pushMode: permissionForPush(mergePush, { branch: base, isNew: false }),
      });
      if (decision.allowed) {
        // A one-shot grant is spent by the write it was granted for.
        if (decision.consume) remoteWrites.spend(worktree);
        const out = await startMerge();
        return sendJson(res, out.status, out.body);
      }
      if (!decision.ask) {
        return sendJson(res, 403, {
          error: `nothing was started: ${decision.why}. The merge agent pushes the base branch as its last phase, so the panel will not start one while remote writes are refused.`,
          ...preview,
          prompt: undefined,
        });
      }
      // Local only (the default): park it on the permission box. Answering Allow starts the merge; Deny starts
      // nothing at all, which is the difference between asking and telling.
      const parked = remoteWrites.request({
        kind: "merge",
        worktree,
        project: project.name,
        branch: row.branch,
        remote,
        title: `${label} — ${project.name}`,
        command: `git push ${remote || "<remote>"} ${base}   (PHASE 4 of ${label}, in ${root} — the merge itself is only staged first)`,
        description:
          "the panel's OWN merge flow, which pushes the base branch once the branch has landed and the tests pass. Allow starts the merge agent; Deny starts nothing and touches neither tree.",
        timeoutSeconds: config.remoteWriteSeconds,
        resume: async () => {
          const out = await startMerge();
          if (out.status >= 400) log(`remote-write ${parked.id}: the granted merge could not start — ${out.body?.error || out.status}`);
          // The page finds the new card through the ordinary job events this emits.
          broadcastJobs();
          return out;
        },
      });
      log(`merge ${row.branch} -> ${base} in ${project.name}: parked on the permission box (${parked.id}) — the setting is local-only`);
      return sendJson(res, 202, { pending: { id: parked.id, deadline: parked.deadline, timeoutSeconds: parked.timeoutSeconds, kind: "merge" }, ...preview, prompt: undefined });
    }

    // The UNMERGED chip's fourth outcome: an agent that CHECKS the branch against the base, because the commit count
    // cannot answer it. A squash, a rebase or a hand-rewritten patch leaves the branch carrying commits of its own
    // while the base holds the change under another sha, so "is it on main?" is a question about CONTENT, and
    // lib/verify-prompt.js is the script that answers it from the content itself (a reverse-apply of the branch's own
    // patch to a pristine export of the base).
    //
    // The run writes nothing to either branch, so it does NOT pass through the remote-write box: the only act that
    // follows its answer is the panel's own delete - on LANDED: YES, through the same lib/worktree-remove.js the ✕
    // uses, so a locked tree, a tree with a live agent and a tree with uncommitted work are all still refused.
    // `dryRun` hands the script back without starting anything, the way the merge route does.
    if (route === "/api/worktree/verify-landed" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.path || "").trim();
      if (!asked) return sendJson(res, 400, { error: "path is required" });
      const worktree = path.resolve(asked);
      const info = await stat(worktree).catch(() => null);
      if (!info || !info.isDirectory()) return sendJson(res, 404, { error: `no such directory: ${worktree}` });
      // The same resolution the merge route does, for the same reason: a worktree can live anywhere, so the row's
      // project is the hint and git's own worktree list is the proof that the hint is real.
      let project = spawnFeature.projectForPath(worktree) || registry.projects.find((p) => normPathKey(p.path) === normPathKey(worktree));
      let trees = project ? await worktreeList(project.path).catch(() => []) : [];
      if (!project) {
        const hinted = registry.projects.find((p) => p.name === String(body.project || "").trim());
        if (hinted) {
          const listed = await worktreeList(hinted.path).catch(() => []);
          if (listed.some((w) => normPathKey(w.path) === normPathKey(worktree))) {
            project = hinted;
            trees = listed;
          }
        }
      }
      if (!project) return sendJson(res, 400, { error: `${worktree} is not inside a known project, and is not one of its worktrees` });
      const base = String(project.mainBranch || "");
      if (!base) return sendJson(res, 400, { error: `${project.name} has no base branch (no main/master and no remote default) to check against` });
      const remote = project.remote || null;
      const baseRef = remote ? `${remote}/${base}` : base;
      const row = await scanWorktree(worktree, { remoteRef: baseRef, mainBranch: base }, "fast");
      if (row.error) return sendJson(res, 400, { error: row.error });
      if (row.branch === base) return sendJson(res, 409, { error: `${path.basename(worktree)} is on ${base} itself - there is nothing to check` });
      if (row.ahead === null) return sendJson(res, 409, { error: `cannot count commits against ${baseRef} in this worktree - is the base ref there?` });
      if (row.ahead === 0) return sendJson(res, 409, { error: `${row.branch} has no commits off ${base} - there is nothing to check` });
      const label = verifyLabel(base);
      // One check agent per worktree: a second would spend the gateway's run on the answer the first one is writing.
      const running = jobs
        .list()
        .find((j) => isLiveJobStatus(j.status) && normPathKey(jobTreePath(j)) === normPathKey(worktree) && String(j.label || "").startsWith("CHECKING "));
      if (running) return sendJson(res, 409, { error: `an agent is already checking this worktree (${running.label || running.thread})` });
      const list = await gitIn(worktree, ["log", "--oneline", "-20", `${baseRef}..HEAD`], 20000);
      const commitList = list.ok ? list.out.split("\n").filter(Boolean) : [];
      const root = (trees.find((w) => w.branch === base) || trees[0] || { path: project.path }).path;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const lock = locks.check({ project: project.name, path: worktree, branch: row.branch });
      const prompt = verifyPrompt({
        project: project.name,
        worktree,
        root,
        branch: row.branch,
        base,
        baseRef,
        remote,
        ahead: row.ahead,
        commits: commitList,
        stamp,
        // What the board knows, so the agent reads a clean tree rather than trusting this line: the panel will refuse
        // the delete for a dirty tree, and the report has to say so before the reader wonders why nothing moved.
        dirty: row.dirty,
        untracked: row.untracked,
        locked: lock.locked ? lock : null,
        panelPort: config.port,
        scratchBase: tmpdir(),
      });
      const thread = makeThreadName(`${label} ${project.name}`);
      const preview = { project: project.name, base, baseRef, remote, branch: row.branch, ahead: row.ahead, root, worktree: worktree.replace(/\\/g, "/"), label, thread, prompt, lock: lock.locked ? lock : null };
      if (body.dryRun) return sendJson(res, 200, { dryRun: true, ...preview });
      const transport = await jobs.probe();
      if (!transport.reachable || !transport.capabilities?.runs) {
        return sendJson(res, 503, { error: gatewayRefusalText(transport, transport.url), ...preview, prompt: undefined });
      }
      const top = await gitIn(worktree, ["rev-parse", "--show-toplevel"], 15000);
      const ownerPath = top.ok && top.out ? top.out : worktree;
      // `remoteWrite: "none"` is the promise this run makes: a check reads, so the landing paragraphs stay out of its
      // brief and no push guard is installed for a push it must never make.
      const job = await jobs.create({ prompt, thread, cwd: worktree, existing: true, ownerPath, project: project.name, remoteWrite: "none" });
      // The label is what the sweep reads the answer back from, so it is set before the card draws.
      jobs.setLabel(job.thread, label);
      if (job.status === "failed") return sendJson(res, 502, { error: job.error || "the run could not be started", job, ...preview, prompt: undefined });
      log(`check ${row.branch} against ${base} in ${project.name}: job ${job.id} (${job.status})`);
      return sendJson(res, 202, { job, ...preview });
    }

    // Give a worktree a name of its own: the directory and its branch. The row is looked up by path, and the whole
    // operation refuses while an agent is running in the tree - see renameWorktree().
    //
    // This is the DELIBERATE half: it renames whenever the reader asks, including a tree the automatic half has
    // already named (replacing a name is the point), and it writes down who asked and when - the naming ledger's
    // record is what stops every later automatic rename of this tree.
    if (route === "/api/worktree/rename" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      const out = await renameWorktree({
        projectName: String(body.project || "").trim(),
        target: String(body.path || "").trim(),
        name: String(body.name || "").trim(),
        by: String(body.by || "").trim().slice(0, 80) || "the reader",
        how: String(body.how || "").trim().slice(0, 160) || "renamed from the row",
      });
      if (out.error) return sendJson(res, out.status || 500, { error: out.error });
      return sendJson(res, 200, { ...out, name: path.basename(out.path), namedLine: describeNaming(out.named) });
    }

    // Clone a repo over SSH into ONE of the configured scan roots - what the folder accordion's "+" uses: the root is
    // the folder you clicked, the name is the repo, and `host` is the dropdown beside the input. The URL comes from the
    // CHOSEN HOST'S OWN RECORD (lib/hosts.js `cloneTarget`): `clone.ssh` on that record, over the same tokens the links
    // use, so github's route and git.sefl.com's route are data and a third host is a record rather than a patch.
    // Nothing here builds a URL from a literal, and no host is assumed: a missing id, an id that is not in the file, a
    // record with no clone.ssh, or a name that is a URL / a path / carries `..` is refused with a sentence naming the
    // host and what it could not resolve. `host` and `hostName` ride every answer so a failure names the route tried.
    // Responds as soon as git finishes; discovery picks the new repo up on the next pass (the refresh below is
    // deliberately not awaited - probing 94 repos would stall the response).
    if (route === "/api/clone" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
      const rootNorm = norm(body.root);
      const roots = (config.scanRoots || []).map(norm).filter(Boolean);
      if (!rootNorm || !roots.some((r) => r.toLowerCase() === rootNorm.toLowerCase())) {
        return sendJson(res, 400, { error: `root must be one of scanRoots: ${rootNorm || "(none)"}` });
      }
      const typed = String(body.name || "").trim();
      const target = hosts.clone(String(body.host || "").trim(), typed);
      if (!target.url) {
        return sendJson(res, 400, { error: target.why, host: target.host || String(body.host || "").trim() || null, name: typed });
      }
      const dest = path.join(rootNorm, target.destName);
      try {
        await stat(dest);
        return sendJson(res, 409, { error: `${dest} already exists`, dest, host: target.host, hostName: target.hostName, url: target.url });
      } catch {
        /* good: nothing there yet */
      }
      // A dry run answers what the route WOULD do, from the same record, without a network call: it is how the page
      // and the tests prove which host a choice builds for. Nothing is cloned and nothing on disk changes.
      if (body.dryRun) {
        return sendJson(res, 200, { dryRun: true, ok: true, host: target.host, hostName: target.hostName, url: target.url, dest, coordinates: target.coordinates });
      }
      const t0 = Date.now();
      const r = await gitIn(rootNorm, ["clone", "--no-single-branch", target.url, dest], 300000);
      if (!r.ok) {
        const reason = String(r.err || r.out || "git clone failed").split("\n").slice(-4).join(" ");
        return sendJson(res, 502, {
          error: `clone from ${target.hostName} (${target.host}) failed at ${target.url}: ${reason}`,
          host: target.host,
          hostName: target.hostName,
          url: target.url,
          dest,
          tookMs: Date.now() - t0,
        });
      }
      log(`cloned ${target.url} from ${target.host} -> ${dest} (${Date.now() - t0}ms)`);
      // `{ after: true }`: the clone happened AFTER any pass already walking the roots began, so joining that pass
      // would answer the board the clone just changed. This is the same wait the reload and scan-roots routes take,
      // and it is what makes a project added while the panel is up appear without a restart even during boot.
      void registry
        .refresh({ after: true })
        .then(() => broadcastSnapshot())
        .catch(() => {});
      return sendJson(res, 200, { ok: true, host: target.host, hostName: target.hostName, url: target.url, dest, tookMs: Date.now() - t0 });
    }

    // Create a NEW local git project inside ONE of the configured scan roots - the second action in
    // the folder accordion's "+" row, beside the clone. Nothing is fetched, cloned or pushed: `git
    // init` on `main` plus ONE commit, because a repo with an unborn HEAD scans as NO BASE REF and
    // every spawn off it is refused until something is committed.
    if (route === "/api/project/new" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req);
      const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
      const rootNorm = norm(body.root);
      const roots = (config.scanRoots || []).map(norm).filter(Boolean);
      if (!rootNorm || !roots.some((r) => r.toLowerCase() === rootNorm.toLowerCase())) {
        return sendJson(res, 400, { error: `root must be one of scanRoots: ${rootNorm || "(none)"}` });
      }
      // ONE path segment with the same charset /api/clone accepts for a repo — no `owner/`, no
      // separators, no URL. A leading dot is refused too, which is what keeps `.` and `..` from
      // resolving the destination out of the scan root.
      const name = String(body.name || "").trim();
      if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) {
        return sendJson(res, 400, { error: `not a project name: ${name || "(none)"}` });
      }
      const dest = path.join(rootNorm, name);
      try {
        await stat(dest);
        return sendJson(res, 409, { error: `${dest} already exists`, dest });
      } catch {
        /* good: nothing there yet */
      }
      const t0 = Date.now();
      const made = await gitIn(rootNorm, ["init", "-q", "-b", "main", dest], 30000);
      if (!made.ok) {
        return sendJson(res, 502, { error: String(made.err || made.out || "git init failed").split("\n").slice(-4).join(" "), dest });
      }
      // ONE commit, written here rather than left to the reader: HEAD and refs/heads/main both have
      // to exist, or the board reads NO BASE REF and the project's first spawn is refused.
      try {
        await writeFile(path.join(dest, "README.md"), `# ${name}\n\nA new local git project, created from the panel's folder **+**.\n`, "utf8");
        await gitIn(dest, ["add", "README.md"], 15000);
        const args = ["commit", "-q", "--no-gpg-sign", "-m", `Initial commit — ${name}`];
        let commit = await gitIn(dest, args, 30000);
        if (!commit.ok && /tell me who you are|unable to auto-detect email|empty ident|Please tell me who/i.test(String(commit.err || commit.out || ""))) {
          // No identity on this machine: a local bot identity keeps the commit attributable instead
          // of failing on a prompt no one can answer (the /api/repo/first-commit fallback).
          commit = await gitIn(dest, ["-c", "user.name=Hermes Panel", "-c", "user.email=panel@localhost", ...args], 30000);
        }
        if (!commit.ok) throw new Error(String(commit.err || commit.out || "git commit failed").split("\n").slice(-4).join(" "));
      } catch (e) {
        // Never leave a half-made project behind: an inited folder with no commit is exactly the
        // NO BASE REF state this route exists to avoid, so it goes before the refusal does.
        await rm(dest, { recursive: true, force: true }).catch(() => {});
        return sendJson(res, 502, { error: `could not make the first commit: ${String(e.message || e)}`, dest });
      }
      const sha = String((await gitIn(dest, ["rev-parse", "--short", "HEAD"], 10000)).out || "").trim();
      log(`new project ${dest} on main (${sha}) — local only, nothing pushed`);
      // `{ after: true }`, for the same reason the clone takes it: this project did not exist when any in-flight
      // pass began, so that pass cannot be the one that answers it.
      void registry
        .refresh({ after: true })
        .then(() => broadcastSnapshot())
        .catch(() => {});
      return sendJson(res, 201, { ok: true, dest, branch: "main", sha, tookMs: Date.now() - t0 });
    }

    if (route === "/api/fetch" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      await readBody(req).catch(() => ({}));
      // Fire and forget: a sweep across every project is minutes of git work, and the button must not
      // hold the request open for it. Rows update over SSE as each fetch lands.
      void scheduler
        .fetchPass({ force: true })
        .then(() => scheduler.fullPass())
        .catch(() => {});
      return sendJson(res, 200, { ok: true, started: true });
    }

    if (route === "/api/reload" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      await readBody(req).catch(() => ({}));
      const canReuseBoot = bootPassCanSatisfyReload && (!bootPassFinishedAt || Date.now() - bootPassFinishedAt < 1500);
      bootPassCanSatisfyReload = false;
      const nextConfig = await loadConfig();
      if (canReuseBoot && JSON.stringify(nextConfig) === bootConfigJson) {
        await bootPass;
      } else {
        await bootPass;
        config = nextConfig;
        logger.setLevel(nextConfig.logging.level);
        scheduler.stop();
        pool.close();
        pool = new Pool(config.threads);
        scheduler = new Scheduler({
          config,
          store,
          pool,
          registry,
          getProjects: () => projectsOf(registry),
          panelAgents: () => jobs.agentPaths(),
          panelThreads: () => jobs.panelRunThreads(),
          onWorktreeSeen: (project, tree) => seedTreeName(project, tree),
          // A reload keeps the store, so the rows are the same rows: the cache keeps recording them and the page keeps
          // its completion gate. Missing these here is how a reloaded panel would stop writing the file.
          onRowRead: () => treeCache.schedule(store),
          onProjectMeta: () => treeCache.schedule(store),
          onScanComplete: (info) => broadcastTreeList(info),
          traffic: interactiveTraffic,
          pruneTurnover: (project) => pruneTurnoverForProject(project),
          checkTurnover: (project) => checkTurnoverRefs(project),
        });
        // `{ after: true }`: this reload has just READ the file, so a discovery pass that began before the read
        // answers with the rows the file no longer holds - and `refresh()` would otherwise join it instead of
        // running (lib/projects.js `refresh`). The scan-roots route already waits this way for the same reason.
        await registry.refresh({ after: true });
        await scheduler.start();
      }
      // The cards are re-read against git's registry after a reload too: a tree cut while the panel was down has no
      // row yet, and its card must not wait for a manual attach.
      void reconcileJobTrees({ force: true });
      void sweepCheckedLandings();
      void sweepReleases("reload").catch(() => {});
      broadcastSnapshot();
      return sendJson(res, 200, { ok: true, projects: config.projects.map((p) => p.name) });
    }

    // ---- restarting the gateway or this panel --------------------------------------------
    // An operator action, answerable from an assistant turn: the request returns at once and the action
    // runs only once the requesting turn has ended, because restarting the gateway synchronously kills
    // the very turn that asked for it. The preflight is synchronous, so a missing provider key is
    // refused here rather than discovered after the new process is up and every run is dying.
    if (route === "/api/restart" && req.method === "GET") {
      return sendJson(res, 200, restart.state());
    }

    if (route === "/api/restart" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      // The HTTP boundary refuses a null or missing reason, so no such entry can reach the queue and later be
      // written into restart.json as `"reason": null`. The controller refuses it too — this is the boundary half,
      // worded once in lib/restart.js so the two cannot drift.
      if (body.reason === null || body.reason === undefined || typeof body.reason !== "string" || !body.reason.trim()) {
        return sendJson(res, 400, { ok: false, error: REASON_REQUIRED, restart: restart.state() });
      }
      try {
        const record = restart.request({ target: body.target, reason: body.reason, waitFor: body.waitFor || body.thread, force: body.force === true });
        log(`restart queued: ${record.target} (${record.id}) — ${record.thread ? `it runs once ${record.thread} has no turn running` : "nothing was named to wait for, so it starts now"}`);
        return sendJson(res, 202, { ok: true, restart: record, provider: record.provider, assistant: assistant.state() });
      } catch (e) {
        return sendJson(res, Number(e.status) || 400, { ok: false, error: String((e && e.message) || e), restart: restart.state() });
      }
    }

    // A queued restart the reader has changed their mind about. Same page gate as the POST above, and the same
    // shape of answer: 200 with the queue that remains, or 404 when the id is not one this panel is holding. A
    // cancel is only ever about a WAIT — a restart already running answers 409 and is left alone.
    if (route === "/api/restart/cancel" && req.method === "POST") {
      if (!authorised(req, config.token)) return sendJson(res, 403, { error: "bad or missing x-panel-token" });
      const body = await readBody(req).catch(() => ({}));
      try {
        const dropped = restart.cancel(body.id || body.restartId);
        if (!dropped) {
          return sendJson(res, 404, { ok: false, error: `no queued restart with id ${String(body.id || body.restartId || "(none)")}`, restart: restart.state() });
        }
        log(`restart cancelled: ${dropped.target} (${dropped.id}) — it was still waiting, and it will not run`);
        return sendJson(res, 200, { ok: true, cancelled: { id: dropped.id, target: dropped.target }, queue: dropped.queue, restart: restart.state() });
      } catch (e) {
        return sendJson(res, Number(e.status) || 400, { ok: false, error: String((e && e.message) || e), restart: restart.state() });
      }
    }

    if (route === "/api/stream") return handleStream(req, res, { clients, boardText, boardBaseline: (text) => boardCache.parsedText(text), snapshotText: streamSnapshotText, snapshotFrame: leanSnapshotFrameFor, snapshotSince: streamResumeFrameFor, metrics: streamMetrics, fullReady: paintReady });

    return serveStatic(req, res, staticRoute, build);
  } catch (e) {
    // The answer may already be on the wire (a static file half-written, an SSE client that died
    // mid-write). sendJson there throws ERR_HTTP_HEADERS_SENT *inside* the catch, which rejects the
    // async handler - an unhandled rejection from a routine client disconnect, and a possible exit.
    if (res.headersSent) {
      log(`${req.method} ${route} failed after the headers were sent: ${String((e && e.message) || e)}`);
      return res.destroy();
    }
    // A caller's mistake is one the handler named (HttpError). Everything else is a bug in this
    // process: 500 and a log line, instead of the 400 that used to make it invisible.
    const status = errorStatus(e);
    const detail = String((e && e.message) || e);
    if (status >= 500) log(`${req.method} ${route} failed (${status}): ${detail}${e?.stack ? `\n${e.stack}` : ""}`);
    return sendJson(res, status, { error: status >= 500 ? `the panel could not answer that: ${detail}` : detail });
  }
});

// ---- legacy trees get a parent, slowly ---------------------------------------------------------------------------
// A tree the panel did not cut has no record, so its parent is reconstructed (lib/parents.js): from the branch's own
// reflog when git still has the creation line, and from the ticket id in its name when it does not. That is git work
// per unresolved branch, it changes only when somebody branches or merges, and a reconstruction can never drive a
// write — so it runs on its own slow clock over the trees the board is actually showing, never on a scan tick, and
// never in the boot path (the board must come up before this).
let parentsWarmAt = 0;
const nonGitBackfillWarned = new Set();

function hasGitMetadata(dir) {
  if (!dir) return false;
  const dotGit = path.join(dir, ".git");
  try {
    const st = statSync(dotGit);
    if (st.isFile()) return true;
    if (st.isDirectory()) return existsSync(path.join(dotGit, "HEAD"));
    return false;
  } catch {
    return false;
  }
}

async function warmParents() {
  if (Date.now() - parentsWarmAt < config.stewardRefreshSeconds * 1000) return;
  // A pass with nothing to look at must not spend the whole window: the first one fires 20 s in, and on a slow boot
  // discovery has not finished by then, so a pass that returned here after setting the clock left every legacy tree
  // reading "unknown" for the next five minutes. The configured projects are known at boot, so they are the fallback.
  const projects = (registry.projects?.length ? registry.projects : config.projects) || [];
  if (!projects.length) return;
  parentsWarmAt = Date.now();
  let learned = 0;
  let guessed = 0;
  let forgotten = 0;
  let forgottenCut = 0;
  // The branches every project answered, for the STORE scrub below (queue row 1236): the same read that fills the
  // parent books, keyed by repository, so the three stores that name a tree can be judged without a second git pass.
  const branchFacts = new Map();
  for (const project of projects) {
    const repoKey = String(project?.path || project?.name || "");
    if (repoKey && nonGitBackfillWarned.has(repoKey)) continue;
    if (!hasGitMetadata(project?.path)) {
      if (repoKey) {
        if (nonGitBackfillWarned.size >= 200) nonGitBackfillWarned.clear();
        nonGitBackfillWarned.add(repoKey);
        log(`parent backfill skipped for ${project?.name || repoKey}: not a git repository (${project?.path || "no path"})`);
      }
      continue;
    }
    // The whole REPO, never the rows the board happens to be showing: this pass exists to fill in every legacy tree,
    // and a board that has only scanned the project's own checkout so far used to hand it [`master`] — one branch,
    // resolved, window spent, and every other tree still reading "unknown" five minutes later. `refresh()` starts from
    // the repo's own branch list anyway; what it skips cheaply is the branches it already has an answer for.
    try {
      const out = await parents.refresh({ project: project.name, repoDir: project.path, mainBranch: project.mainBranch });
      learned += out.learned || 0;
      forgotten += out.forgotten || 0;
      guessed += parents.state(project.name).filter((r) => r.parentSource === "backfilled").length;
      // …AND THE CUT BOOK FORGETS WITH IT (queue row 1161, lib/jobs.js `pruneParents`): a record no tree and no
      // branch stand for any more, or one whose branch's PR reads MERGED while no run holds its tree. The facts are
      // read HERE, in the one place that already spends a few git calls per project on this clock, and handed in as
      // data - two git reads and the board's own rows, never a gh call, so the pass costs no network. A read that
      // failed is passed as null and the rule prunes nothing on it.
      const listed = await worktreeList(project.path);
      const heads = await gitIn(project.path, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], 25000);
      // AND THE THREE STORES THAT NAME A TREE (queue row 1236) read the same repository here, one call, both ref
      // spaces: a branch that exists only on origin is live work, so it keeps its record in every store below.
      const refs = await gitIn(project.path, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"], 25000);
      branchFacts.set(String(project.path), refs.ok ? branchesFromRefs(refs.out) : null);
      const rows = store.rowsFor(project.name) || [];
      const merged = rows
        .filter((r) => r && r.branch && String((r.pr && r.pr.state) || "").toUpperCase() === "MERGED")
        .map((r) => r.branch);
      const pruned = await jobs.pruneParents({
        project: project.name,
        projectDir: project.path,
        worktrees: listed.map((w) => w.path),
        branches: heads.ok ? String(heads.out || "").split("\n").filter(Boolean) : null,
        merged,
      });
      forgottenCut += (pruned.drop || []).length;
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/not a git repository/i.test(msg) && repoKey) {
        if (nonGitBackfillWarned.size >= 200) nonGitBackfillWarned.clear();
        nonGitBackfillWarned.add(repoKey);
        log(`parent backfill skipped for ${project.name}: not a git repository (${project.path})`);
      } else {
        log(`parent backfill for ${project.name} failed: ${msg}`);
      }
    }
  }
  if (learned) log(`parents: ${learned} branch(es) resolved (${guessed} backfilled guess(es) in total — a guess never drives a write)`);
  if (forgotten) log(`parent book: forgot ${forgotten} record(s) whose branch is gone from the repo`);
  if (forgottenCut) log(`cut book: forgot ${forgottenCut} dead record(s) - no tree, no branch, or landed with no run holding it`);
  // THE THREE STORES THAT NAME A TREE FORGET A DEAD ONE HERE (queue row 1236), on the facts the loop above already
  // read: a collision pair is dropped only when BOTH sides are gone, a release request only when it is SETTLED and
  // its tree and branch are gone, an initiative tree record only when its tree and branch are gone. A store whose
  // shape cannot answer (permissions-history has no branch; initiatives-cache is a derived memo) is not reached:
  // tools/stale-store-scrub.mjs owns those two verdicts and prints them. The same rule module decides both, so a
  // record the tool would keep is never dropped here.
  try {
    const facts = factsFromRepos(branchFacts);
    const pairs = collisions.forgetDead({ facts });
    const asked = releases.forgetDead({ facts });
    const attached = initiatives.forgetDeadTrees({ facts });
    if (pairs.dropped.length || asked.dropped.length || attached.dropped.length) {
      log(
        `stores: forgot ${pairs.dropped.length} collision pair(s), ${asked.dropped.length} release request(s) and ` +
          `${attached.dropped.length} initiative tree record(s) whose tree and branch are both gone`,
      );
    }
  } catch (e) {
    log(`store scrub failed: ${String((e && e.message) || e)}`);
  }
}
// ---- the CHECKING agent's answer, acted on -------------------------------------------------------------------
// A check run is read-only, so its answer is the whole product: on LANDED: YES the panel does the one thing that
// answer is for and moves the tree to the Recycle Bin, through the ✕'s own act (lib/worktree-remove.js) so the
// reader's lock, a live agent and the project's own checkout still refuse it. Every other word - PARTIAL, NO,
// SUPERSEDED, or no readable line at all - leaves the tree exactly where it is and the card says which word it read.
//
// A pass over the JOB STORE rather than a callback on the run that answered: a panel restarted between the answer and
// the delete still acts on it, and the store is what survives a restart. `checkedAnswers` keeps one answer to one
// delete per process, and lib/verify-landed.js bounds how old an answer may be before it is history rather than an
// instruction.
const checkedAnswers = new Set();
// Answers whose tree the board has not re-adopted yet. Not `acted`: the answer is still good, and the next tick may
// find the row. Only the one log line is deduped.
const pendingChecked = new Set();
// Bounded: both sets key on a job id, and job ids are never reused, so without a cap they keep every check this
// process has ever answered. A job that has left `jobs.list()` can never be swept again (the sweep reads only that
// list), so ids absent from it are pruned instead of being remembered forever.
const CHECKED_ANSWERS_MAX = 4000;
let sweepingChecked = false;
async function sweepCheckedLandings() {
  if (sweepingChecked) return;
  sweepingChecked = true;
  try {
    // The summary `jobs.list()` hands back has no `finalMessage` (the card store drops it), so each candidate is
    // enriched from the LIVE job first: the answer is the last line of a message the completion payload may have
    // truncated from the start.
    const rows = jobs.list().map((s) => ({ ...s, finalMessage: jobs.get(s.id)?.finalMessage || s.completion?.final?.text || "" }));
    if (checkedAnswers.size > CHECKED_ANSWERS_MAX || pendingChecked.size > CHECKED_ANSWERS_MAX) {
      // Only ids still in the job list can be swept again; everything else is history and safe to forget.
      const live = new Set(rows.map((r) => r.id));
      for (const id of checkedAnswers) if (!live.has(id)) checkedAnswers.delete(id);
      for (const id of pendingChecked) if (!live.has(id)) pendingChecked.delete(id);
    }
    for (const { job, answer } of answeredChecks(rows, { acted: checkedAnswers })) {
      const live = jobs.get(job.id);
      const tree = jobTreePath(job) || "";
      const project = (tree && spawnFeature.projectForPath(tree)) || null;
      const row = project ? store.rowsFor(project.name).find((r) => normPathKey(r.path) === normPathKey(tree)) : null;
      const base = String(project?.mainBranch || "main");
      const say = (text) => {
        if (live) jobs.push(live, { kind: "raw", text });
      };
      if (!answerDeletes(answer)) {
        // PARTIAL, NO, SUPERSEDED: the answer has done its whole job (nothing was deleted) and is spent.
        checkedAnswers.add(job.id);
        say(answerLine(answer, { base }));
        log(`check ${job.id}: answered LANDED: ${answer.verdict} for ${row?.branch || tree || "(no tree)"} - nothing was deleted`);
        continue;
      }
      // The reader's own veto (Settings → Board → Agents clean up) outranks a check agent's YES. It is spent here
      // rather than held: an answer that said "landed" is not a standing instruction, so turning the switch back on
      // must never delete a tree the reader has been reading in the meantime.
      if (!agentCleanupFrom(config.agentCleanup)) {
        checkedAnswers.add(job.id);
        say(`panel: LANDED: ${answer.verdict} - nothing was deleted: agent cleanup is off in Settings → Board → Agents clean up, so this tree is yours to remove`);
        log(`check ${job.id}: LANDED: ${answer.verdict} for ${row?.branch || tree || "(no tree)"} - agent cleanup is off, so nothing was deleted`);
        continue;
      }
      // A YES is only spent when it is ACTED on. Until then the answer is still good and the next tick may find the
      // tree: the boot pass runs 6 s in, and a discovery pass over a loaded box takes longer than that, so `project`
      // (and then `row`) can both be null for a tree that is about to appear. Marking it acted first is what lost a
      // LANDED: YES for good — the sweep that was supposed to wait for the scan never looked at it again. The age
      // window in lib/verify-landed.js retires an answer whose tree never comes back, and the one log line says so.
      if (!project || !row) {
        if (!pendingChecked.has(job.id)) {
          pendingChecked.add(job.id);
          log(`check ${job.id}: LANDED: YES, but ${tree} is not on the board yet - waiting for the scan`);
        }
        continue;
      }
      checkedAnswers.add(job.id);
      const out = await deleteWorktreeRow({ project, row, target: row.path, jobs, locks, onLog: log });
      if (!out.ok) {
        say(answerLine(answer, { base, error: out.error }));
        log(`check ${job.id}: LANDED: YES for ${row.branch}, but ${row.path} was not deleted - ${out.error}`);
        continue;
      }
      store.dropRow(project.name, row.path);
      broadcast({ type: "drop", project: project.name, path: row.path });
      broadcastSnapshot();
      say(answerLine(answer, { base, deleted: true }));
      log(`check ${job.id}: LANDED: YES for ${row.branch} - removed ${row.path} (recycled: ${out.recycled ? "yes" : "no"})`);
    }
  } catch (e) {
    log(`checked-landing sweep failed: ${String((e && e.message) || e)}`);
  } finally {
    sweepingChecked = false;
  }
}
const checkedLandingTimer = setInterval(() => void sweepCheckedLandings(), 10_000);
checkedLandingTimer.unref?.();
// One pass shortly after boot, so an answer a restart interrupted is acted on without waiting for the first tick.
setTimeout(() => void sweepCheckedLandings(), 6_000).unref?.();

const warmParentsTimer = setInterval(() => void warmParents(), Math.max(30_000, config.stewardRefreshSeconds * 500));
warmParentsTimer.unref?.();
// First pass 20s in: late enough that the board is up (the boot pass is local git only), early enough that a legacy
// tree stops reading "unknown" within one screen of the panel opening.
setTimeout(() => void warmParents(), 20_000).unref?.();

// The release executor's own clock (lib/worktrees.js, swept above). A request is normally acted on a couple of seconds
// after the turn that wrote it settles; this tick is for one that arrived while the panel was busy, and the boot pass
// for one a restart interrupted. Zero pending requests cost one pass over a Map and no subprocess at all.
const releaseSweepInterval = setInterval(() => void sweepReleases("tick").catch(() => {}), 60_000);
releaseSweepInterval.unref?.();
setTimeout(() => void sweepReleases("boot").catch(() => {}), 12_000).unref?.();

server.keepAliveTimeout = 60_000;
server.headersTimeout = 65_000;
// The same address and port held by anything else (the case the boot probe cannot see: a listener that came up in
// the moment since) is a refusal in words, not an unhandled 'error' event and a stack trace.
const onListenError = (e) => {
  if (e && e.code === "EADDRINUSE") {
    writeSync(1, `${new Date().toISOString().slice(11, 19)} ${refusalLine(config.host, config.port)} (EADDRINUSE)\n`);
    process.exit(1);
  }
  throw e;
};
server.once("error", onListenError);
// Give a normal worker a brief head start, but let health and the first snapshot answer even if
// a queue file or the filesystem is stalled. The onChange snapshot fills names when it completes.
await Promise.race([roundNamesReady, new Promise((resolve) => setTimeout(resolve, 300))]);
assistant.roundNameIndex.onError = (err) => log(`round names: refresh failed: ${String(err?.message || err)}`);
assistant.roundNameIndex.onChange = () => {
  // The names ride the snapshot; /api/state is polled with no stream open, so the invalidation/drop cannot sit behind
  // the client guard. Broadcast only to whoever is attached.
  dropBoardText();
  if (clients.size) broadcastSnapshot();
};
assistant.roundNameIndex.start();
server.listen(config.port, config.host, () => {
  server.off("error", onListenError);
  log(`agent-worktree-gui on http://${config.host}:${config.port}`);
  // THE HANDOVER RECORD IS SETTLED BY THE PROCESS THAT CAN STILL SPEAK. A panel restart writes `requested` and then
  // exits; only the supervisor or the helper ever wrote `bound`, and both can be gone (a host suspend, a killed tree)
  // before anyone reads the file. Until row restartHandoverStall the record then sat at `requested` for ever: measured
  // 17:19:46 on 2026-12-27, still `requested` the next afternoon. This boot is the last writer, and it can prove the
  // one thing a probe cannot: whether the replacement the record names is this process. A stale request is failed
  // out loud with its age and both pids instead of resting, and a `bound` record is never touched.
  try {
    const settled = panelHandover.settleHandover(config.logsDir, { by: "boot", servingPid: process.pid });
    if (settled.wrote) log(`handover ${settled.record?.id || "(no id)"}: ${settled.state} - ${settled.reason}`);
  } catch (e) {
    log(`handover record not settled: ${String((e && e.message) || e)}`);
  }
  // The bridge's boot spawn (matrix.autoStart, on by default) — fired, never awaited: the panel must come up even
  // when the bridge cannot, and a failure is kept in state().boot for the Gateway tab instead of ending a
  // background promise in silence.
  void matrixBridge.autoStart().then((boot) => {
    if (boot && boot.note) log(`matrix bridge at boot: ${boot.note}`);
  }).catch((e) => log(`matrix bridge auto-start threw: ${String((e && e.message) || e)}`));
  log(`static build ${buildAtBoot.version || "(unversioned)"} — ${Object.keys(buildAtBoot.files).length} file(s) hashed; the shell is no-store, its assets carry ?v= and are cached hard`);
  // Binding off loopback is a deliberate act, so say out loud what it opens and whether the token that
  // guards it is there at all. Reads are still open to anyone who can reach the port.
  if (!["127.0.0.1", "localhost", "::1"].includes(String(config.host).toLowerCase())) {
    log(config.token
      ? "reachable off this machine: writes from other hosts need x-panel-token (the PANEL_TOKEN value; open the panel with ?token=… once); reads stay open"
      : "WARNING reachable off this machine with NO PANEL_TOKEN in the environment — writes from other hosts are refused until one is set");
  }
  log(`projects: ${config.projects.map((p) => p.name).join(", ") || "(none)"} | threads: ${config.threads} | fast ${config.worktreeSeconds}s / full ${config.slowSeconds}s`);
  log(`agent transport: ${jobs.panelDoor().url} (key ${jobs.panelDoor().key ? "loaded" : "MISSING"}) | default cwd ${config.defaultCwd}`);
  void jobs.probe({ fresh: true }).then(async (t) => {
    if (!t.reachable) {
      // The sentence says which failure this was: a probe that timed out is not a gateway that refused, and
      // "until the gateway is back" was a wrong sentence for a slow answer.
      log(`agent transport ${t.timedOut ? "SLOW" : "UNREACHABLE"}: ${gatewayRefusalText(t, t.url)} - spawns will be refused until it answers`);
      // A held reply still gets its repair and its attempt: the reconcile settles a claim the last process died on,
      // and the attempt is refused with the gateway's own words, which is the reason the card shows while it waits.
      void replayHeldReplies().catch((e) => log(`held replies at boot: ${String((e && e.message) || e)}`));
      return; // nothing to ask: a restored turn stays live and pending, and the orphan sweep asks again
    }
    log(`agent transport ready: hermes ${t.capabilities?.version || "?"} · runs ${t.capabilities?.runs ? "yes" : "no"} · steer ${t.capabilities?.steer ? "yes" : "no"} · per-run cwd ${t.capabilities?.runCwd ? "advertised (a run's tools still start in the gateway's directory — measured 2026-10-27)" : "NO (stock gateway — agents run in the gateway's directory)"}`);
    // What the gateway did with the turns this panel lost in a restart. `load()` stamps them `interrupted`
    // without asking, and a run that finished in the meantime must not keep reading "may still be live".
    try {
      const settled = await jobs.reconcileRestored();
      if (settled.length) log(`reconciled ${settled.length} turn(s) a restart cut off: ${settled.join(", ")}`);
    } catch (e) {
      log(`reconcile of restored turns failed: ${String((e && e.message) || e)}`);
    }
    // The assistant's own turn: the boot check found it `running`, so only now — with the reconcile's answer in
    // hand — can a turn the gateway has lost be reported. One resume, and only for a settled `interrupted`.
    try {
      assistant?.resumeAfterRestart?.();
    } catch (e) {
      log(`assistant resume after the reconcile failed: ${String((e && e.message) || e)}`);
    }
    // ...and the runs the reconcile could not give back to a live card because the gateway answering now is
    // not the process that was issued them. A run lives in one process's memory: a card stamped with an older
    // gateway identity is a turn nobody here can watch, and one nobody has told the gateway to stop — nine of
    // those once held every concurrency slot with their session_turn_leases never released. A stop is asked for
    // on each (404/409 tolerated), after the reconcile, so nothing it re-attached is touched.
    try {
      const stopped = await jobs.stopStaleRuns();
      if (stopped.length) log(`asked the gateway to stop ${stopped.length} run(s) this panel inherited from an earlier gateway: ${stopped.map((a) => `${a.runId || a.jobId}${a.already ? " (already gone)" : a.ok ? "" : ` (failed: ${a.error})`}`).join(", ")}`);
    } catch (e) {
      log(`stopping the runs inherited from an earlier gateway failed: ${String((e && e.message) || e)}`);
    }
    // ...and the SESSIONS nobody is running (queue row 1077). Every line above asks about the RUNS the job store still
    // carries; this asks the gateway for its own session list and closes the ones the panel opened that no live job
    // holds. A bounce ends runs without anybody stamping `ended_at` on their sessions, so without this pass the
    // gateway keeps a pile of sessions that read open for ever, a re-attach pass is handed sessions that look live and
    // link to nothing, and a row can read stale while its session reads running. It runs LAST of the three because
    // the reconcile and the stops decide which cards are still live: a card re-attached above is a live job and its
    // session is left alone, and a run asked to stop above has no live job to protect it. The queue rows are handed
    // over as run pointers because a row's own `runId` and tree outlive a job record the store has lost, and a run the
    // runs API still holds is reported by run id and tree rather than closed.
    try {
      const pointers = assistant?.queuedRunPointers?.() || [];
      const sessions = await jobs.reconcileBootSessions({ runPointers: pointers });
      if (sessions.reported.length) {
        for (const r of sessions.reported) log(`boot sessions: run ${r.runId} in ${r.tree || "a tree nobody recorded"} still holds session ${r.session} - left open, the row is reported rather than closed`);
      }
      if (sessions.left.length) log(`boot sessions: ${sessions.left.length} session(s) left alone (not this panel's, or deferred): ${sessions.left.map((s) => s.id).slice(0, 8).join(", ")}${sessions.left.length > 8 ? ", ..." : ""}`);
    } catch (e) {
      log(`boot session reconcile failed: ${String((e && e.message) || e)}`);
    }
    // ...and the reader's held replies, LAST: the reconcile above has already said which restored turn is still live,
    // so a hold whose thread is turning keeps its place instead of racing a run, and a hold whose turn died with the
    // last process is started now, in arrival order, with the attachments the record stored. Fired, not awaited: the
    // panel is answering HTTP already, and a hold whose thread is still busy is started by the settle hook when that
    // run ends. The record was written BEFORE any turn was accepted, which is the whole reason this boot can find it.
    void replayHeldReplies().catch((e) => log(`held replies at boot: ${String((e && e.message) || e)}`));
  });
});

// Seed the store from the panel's own project list BEFORE anything slow: `/api/state` with zero projects for the
// ~25s its first sweep takes, which the page renders as "No git repos found under scanRoots" - the board vanished
// and came back a minute later.
// WHICH list that is belongs to the registry (lib/projects.js `answer()`): during the boot window it answers the
// STORE, which is the panel's own record and never the projects.json a previous process wrote. The cache is only
// the answer when the store is empty, and that is this block's other branch: with nothing to start from it WAITS
// for discovery so the boot pass scans the repos under scanRoots instead of a file.
const bootHadProjects = registry.projects.length > 0;
try {
  if (!bootHadProjects && (config.scanRoots || []).length) {
    await registry.refresh().catch((e) => log(`project discovery failed: ${String((e && e.message) || e)}`));
  }
  for (const p of registry.projects) store.ensureProject(p);
  // Stage A: the tree cache carries the last full pass's project meta; seed it after discovery so a restart does not
  // pay the meta walk. A project the cache does not know (or an aged entry) falls back in fullPassProject.
  for (const p of cachedTreeList?.projects || []) {
    if (!p?.remoteRef || !p.remoteTip) continue;
    store.patchProject(p.name, {
      remoteRef: p.remoteRef,
      hasRemote: p.hasRemote,
      remoteTip: p.remoteTip,
      remoteTipSubject: p.remoteTipSubject,
      remoteTipDate: p.remoteTipDate,
      localMain: p.localMain,
      mainAhead: p.mainAhead,
      mainBehind: p.mainBehind,
      metaAt: p.metaAt || null,
    });
  }
  if (!config.defaultCwd) config.defaultCwd = registry.projects[0]?.path || process.cwd();
  // The cached board's full snapshot before the first row, then one every 10 s while the boot walks: the board frame
  // already reaches each attaching client, but the panes (todos, collisions, jobs) otherwise wait for the first
  // project's rows. The final broadcast in the finally is still the complete board.
  const bootSlice = createBootSlice({ snapshot: () => bootSnapshotPush(), intervalMs: 10_000 });
  bootSlice.start();
  scheduler.onBootSlice = () => bootSlice.slice();
  await scheduler.start();
  // The heap sentinel starts with the board, not with module load: it must never run while `jobs` and the route
  // maps are still in their temporal dead zone. One unref'd 30s timer; it warns once and never acts.
  startMemoryWatch();
  // A card whose tree has no row is matched against git's own worktree list at boot, and again on a slow clock (a
  // tree cut while the panel was up is caught by the job event itself, see scheduleJobTreeReconcile).
  void reconcileJobTrees({ force: true });
  jobTreeReconcileTimer = setInterval(() => void reconcileJobTrees(), 10_000);
  jobTreeReconcileTimer.unref?.();
  // The stage timer's ticker (docs/pipelines.md §6): one interval for every waiting tree, started after the first
  // sweep so a boot that is still reading git does not also read a host. A wait registered before this restart is due
  // here too — it is in the tree book, not in the process.
  startPipelineWaitTicker();
  void sweepCheckedLandings();
  void sweepReleases("boot").catch(() => {});
  // The removals a previous run could not finish (lib/worktree-remove.js's ledger): tried once, here, through the same
  // remover and every guard it holds. Never a boot dependency - a tree held by a process that is still exiting must
  // not delay the board.
  void sweepStandingRemovalsAtBoot().catch((e) => log(`worktree removal sweep at boot: ${String((e && e.message) || e)}`));
  // The directories git no longer knows (`.worktrees` minus `git worktree list --porcelain`). Separate from the ledger
  // sweep above because a folder git forgot is never IN that ledger: nothing else on this panel ever looks at it.
  void sweepOrphanWorktreesAtBoot().catch((e) => log(`worktree orphan sweep at boot: ${String((e && e.message) || e)}`));
  // The sweep that finds repos created since the last run is not a boot dependency when a cached project
  // list was already seeded: it runs behind the first scan pass, and new projects appear when it lands.
  if (bootHadProjects) {
    void registry.refresh().catch((e) => log(`project discovery failed: ${String((e && e.message) || e)}`));
  }
} finally {
  bootPassFinishedAt = Date.now();
  resolveBootPass();
  // …and every page that sat through the boot draws the board ONCE, complete, instead of watching
  // ~400 rows arrive one frame at a time while the loop also paused (see the store.onEvent gate
  // above). This is the same snapshot /api/state would build; nothing about it is special-cased.
  broadcastSnapshot();
}

// The exit path, shared by a signal and a panel restart: the replacement has to be able to bind the
// port, so nothing waits on the SSE clients beyond the same two seconds this always allowed.
// Async since 2026-11-09: the child sweep awaits kills that no longer block the event loop
// (lib/child-tree.js `killTree`), and the restart controller awaits this promise exactly as before.
async function shutdown(code = 0) {
  log(`shutting down (exit ${code})`);
  treeFactsWorkers.close();
  // Every helper this panel started dies with it, tree and all: a scan's git, a push's hook, a check agent's
  // helper. Before the pool and the listener go, so nothing is left writing into a tree that is about to be
  // released. `killAllSync` on `exit` is the backstop for an exit that never reaches here.
  try {
    const killed = await panelChildren.killAll("the panel is shutting down");
    if (killed) log(`child processes killed on shutdown: ${killed}`);
  } catch (e) {
    log(`child process cleanup failed: ${String((e && e.message) || e)}`);
  }
  try {
    scheduler.stop();
  } catch {
    /* an already-stopped scheduler is not a failure */
  }
  // The last reads of this process go to disk before it goes: the next boot's first paint is the board this one last
  // had (lib/tree-cache.js). Synchronous on purpose - the exit below does not wait for another tick.
  try {
    treeCache.flush(store);
  } catch (e) {
    log(`tree cache: the last write failed (${String((e && e.message) || e)})`);
  }
  try {
    snapshotFile.flushSync();
  } catch (e) {
    log(`snapshot cache: the last write failed (${String((e && e.message) || e)})`);
  }
  // A write the job store accepted and had not landed yet goes to disk in the same breath (queue row 1259). Its
  // debounce is unref'd, so the timer is not what kept this process up, and nothing else would have flushed it: the
  // close is synchronous and the store logs the line that says what it wrote. A panel that leaves inside the window
  // therefore loses nothing, and the next boot reads the store it was last told about.
  try {
    jobs.close("shutdown");
  } catch (e) {
    log(`jobs store: the last write failed (${String((e && e.message) || e)})`);
  }
  stopPipelineWaitTicker();
  assistant.roundNameIndex.stop();
  clearInterval(heartbeat);
  for (const res of clients) {
    clients.delete(res);
    try {
      if (!res.destroyed && !res.writableEnded) res.end();
    } catch {
      try {
        res.destroy?.();
      } catch {
        /* already gone */
      }
    }
  }
  if (memoryWatchTimer) {
    clearInterval(memoryWatchTimer);
    memoryWatchTimer = null;
  }
  if (heldTimer) {
    clearInterval(heldTimer);
    heldTimer = null;
  }
  clearInterval(collisionSweepTimer);
  clearInterval(assistantWatchdogTimer);
  clearInterval(orphanSweepTimer);
  clearInterval(elementSweepTimer);
  clearInterval(checkedLandingTimer);
  clearInterval(warmParentsTimer);
  clearInterval(releaseSweepInterval);
  if (jobTreeReconcileTimer) {
    clearInterval(jobTreeReconcileTimer);
    jobTreeReconcileTimer = null;
  }
  epsRing.stop();
  loopLag.stop();
  try {
    pool.close();
  } catch {
    /* ...nor is a closed pool */
  }
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 2000).unref?.();
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => void shutdown(0));
}
// A death that never reaches shutdown() still names itself: code, heap, rss, uptime and the activity the
// process was in, written synchronously before the process is gone (lib/exit-diagnostics.js).
installExitDiagnostics({ activity: () => currentActivity() });
// A path out of the process that never reaches shutdown() (a thrown boot, `process.exit` from a route): the
// registry gets one synchronous sweep so a helper cannot outlive the panel it was started for.
process.once("exit", () => {
  try {
    panelChildren.killAllSync("process exit");
  } catch {
    /* nothing may throw on the way out */
  }
});
if (process.env.PANEL_PARENT_WATCH_STDIN === "1") {
  process.stdin.resume();
  process.stdin.on("end", () => void shutdown(0));
  process.stdin.on("close", () => void shutdown(0));
  process.stdin.on("error", () => void shutdown(0));
}

