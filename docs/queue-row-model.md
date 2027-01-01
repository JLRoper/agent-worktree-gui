# The queue row: its tree, its children, its states and its closing rules

One page for the row model the reader settled on 2026-12-01 (row 858). It states the shape, the five stored states,
the READY wait, the three closing rules and every refusal to close. `docs/tree-kinds.md` is the cut's page; this is
what happens to a row afterwards.

## The three nouns

The panel keeps three words apart, and no comment, title or report may move one onto another's work:

| noun | what it is | one example |
| --- | --- | --- |
| **turn** | one exchange in a console: the reader's message and the assistant's answer, keyed by a job id | "the turn that filed row 941 ran on assistant-3's thread" |
| **task** | one queue row: a unit of work in ONE assistant's queue, with its own state, thread and tree | "row 941 is a task in assistant-3's queue" |
| **tree** | one git worktree and the branch checked out in it | "the task's tree is the nounGlossary worktree on its own branch" |

The initiative chip in the queue pane is a TASK chip. It is drawn on a task row and answers which initiative holds this
task's worktree; it never says which initiative a turn belongs to, because a turn has no initiatives of its own. A
commit subject or a rendered changelog line written before this section may say turn where it means task: that is
history, kept as written and never rewritten for a word.

## The readers, listed before the change

The settle and the row shape are read in more than one place, and the list below was taken before any edit so a change
could not land on a reader nobody named.

| reader | what it reads |
| --- | --- |
| `lib/assistant/queue.js` | the schema: `TASK_STATES`, `TASK_OPEN`, `pickTask`, `setTaskState`, `linkTaskRun`, `editTask`, and the re-exports every import site uses |
| `lib/assistant/queue-read.js` | `decorateTasks`, `queueCounts`, `queueDigest`, `markerOf`, and `settleTasks` - the read model and the settle |
| `lib/assistant/queue-ops.js` | `queueView`, `queueBriefing`, `crossQueueBriefing`, and `sweepQueuesPass`, which owns every git and host read the settle is handed |
| `lib/assistant/queue-hold.js` | the run, hold and order half: `TASK_BUCKET`, `runLiveness`, `holdState`, `staleReason`, `byQueueOrder` |
| `lib/assistant.js` | the re-export of `settleTasks`, `sweepQueues`, and the SPAWN row checks |
| `lib/assistant/landed.js` | `judgeLanded`, `localCommit`, and the new `baseMoved`: the content proofs |
| `lib/branch-kind.js` | the three kinds a row states (`research`, `implementation`, `turnover`) and the labels and marks |
| `lib/jobs.js` | `rememberParent`, `treeKindFor`, `makeWorktree`: the parent and kind records |
| `lib/scan.js` | the scanned row's `head`, `verdict`, `verdictHead`, `parent`, `parentSha` and counts |
| `lib/scheduler-lifecycle.js` | `decorate`: `row.pr`, `row.prLast`, `row.prUrl`, `row.remoteBranch` |
| `lib/project.js` | `prFor`, `buildPrIndex`, `prIndex`: the PR brief and its merge facts |
| `lib/store.js` | `putRow`: verdict inheritance, `verdictStale`, and the "safe to remove" flag |
| `lib/steward.js` | `inspectProject`, `classify`, `deletable`: the reap |
| `lib/wave-lanes.js`, `lib/waves.js`, `lib/wave-views.js` | the wave member state, which is the queue state, and a lane folded from its members |
| `lib/collision-detect.js`, `lib/task-pipeline-tree.js` | the open rows that claim a tree |
| `lib/spawn-check.js` | the row and lane refusals a SPAWN reads |
| `public/board/queue-row.js` | the marker, the state word, the title, the READY chip and `QUEUE_BUCKET` |
| `public/board/queue-detail.js` | the card head, the READY clock and the pane's counts line |
| `public/core/waves-lane.js` | the five member words a lane may draw |
| `routes/initiatives-read.js` | the per-assistant state counts on an initiative card |
| `tools/verify-assistant-queue*.mjs`, `tools/verify-row-chips.mjs` | the queue's own gates and the project's row-chip gate |

## The row shape

A row names its OWN tree - `worktree`, and the `cut` receipt's branch and sha - and, when it is a feature container,
the children cut from it:

```json
{
  "id": 12, "title": "the feature", "state": "running",
  "worktree": "<repo>/.worktrees/20261201_2334_ROW-858_queueRowModel",
  "kind": "turnover",
  "children": [
    { "thread": "child-agent", "tree": "<repo>/.worktrees/child-abc123",
      "branch": "wtgui/child-abc123", "commit": "def5678", "state": "ready", "landed": false }
  ]
}
```

`children[]` is DERIVED on every read, never stored a second time: the scanned rows' recorded parent names the child
trees, the queue files name each child's thread and state, and the job store answers a live run. The settle adds
`landed`, the content proof. A row may also carry a pipeline round whose stages are `stageRuns[]`; the round's
`assembly` is the ONE branch that lands, and `roundOwesAssembly` refuses a close while it is owed. That gate is
unchanged.

### Every tree the row passed through

`worktree` is the row's CURRENT tree and never the whole truth: a task may hold several worktrees over its life, with
agents running in them, and a later link moves `worktree` on. The history beside it is `trees` - newest LAST:

```json
"trees": [
  { "path": "<repo>/.worktrees/20261201_2334_ROW-858_queueRowModel", "branch": "20261201_2334_ROW-858_queueRowModel",
    "kind": "turnover", "reason": "the cut into 20261201_2334_ROW-858_queueRowModel", "at": "2026-12-04T10:00:00.000Z" },
  { "path": "<repo>/.worktrees/20261204_1032_ROW-956_rowTrees", "branch": "wtgui/rowTrees-abc123",
    "kind": "implementation", "reason": "landed at 2222222", "at": "2026-12-04T12:00:00.000Z" }
]
```

Two writers, one rule (`lib/row-trees.js`). `lib/assistant/queue.js` `linkTaskRun` appends an entry when the row's
worktree MOVES to a path it does not already record as current - a re-link in the same tree appends nothing - and the
settle's close appends the landing entry for the current tree, with the sha the close was measured at as its reason
(`landed at <sha>`). `worktree` stays the current tree, so every reader written before the field existed reads
unchanged, and a queue file written before it reads with no `trees` array at all: absent is "nobody recorded a walk",
never "no tree". A path the row visited earlier is appended again when it returns; the newest `20` entries are kept.
The reuse decision (`lib/spawn-reuse.js` `rowTreeCandidates`) asks `worktree` first, then this history newest first,
then `threadTrees`.

### Every attempt a cut made on the row

`threads` says which agents carried the row and `threadTrees` where each of them worked, but neither is written by a
cut that resolved no row in its grammar. A keyless SPAWN started a run, stamped the row's `cut` receipt and left
`threads` empty, so the card drew the row as queued (or drew its dead attempt) under a live worker. The list that
every cut writes is `runAttempts` - newest LAST:

```json
"runAttempts": [
  { "thread": "wtgui-read-queue-row-1202-in-full-44867c", "tree": "<repo>/.worktrees/20261217_1606_KEY-741984_mainReds3",
    "branch": "20261217_1606_KEY-741984_mainReds3", "runId": "run_11b4280a8afe4607b218f4d147d07960",
    "at": "2026-12-17T21:06:35.139Z", "via": "row" },
  { "thread": "wtgui-read-queue-row-1202-in-full-22f012", "tree": "<repo>/.worktrees/20261217_1807_KEY-741984_mainReds7",
    "branch": "20261217_1807_KEY-741984_mainReds7", "runId": "run_0d90a49d2b59432d89ac4c2310db9a32",
    "at": "2026-12-17T23:07:41.327Z", "via": "prose" }
]
```

`thread` is the worker the run is on; `tree` is the directory it runs in; `branch` is the branch the cut made (the
receipt's, or the job's when the receipt could not be made); `runId` is the gateway's run id, or the panel's job id
when the gateway gave none; `at` is the instant the attempt started; and `via` says how the line NAMED the row -
`task` (a leading id), `row` (a `ROW <id>` token), `prose` (the brief named exactly one row) or `in` (a SPAWN IN).

One writer (`lib/assistant/queue.js` `linkTaskRun`, in the same queue write that links the thread and the run) and one
reader (`lib/row-attempts.js` `attemptsFor`, reached as `taskAttempts`). The reader merges the stored list with what
the older fields still prove - `threads`/`threadTrees`/`threadRuns`, and a `cut` receipt whose thread the list never
carried - so a row written before the field existed reads exactly as it did plus that receipt, and no file has to be
migrated. `noteAttempt` updates a re-link of the same thread on the same run in place (a resume is not a second
attempt) and appends a second run on a carried thread (a retry is), and the newest `20` are kept.

The card reads `runAttempts` through `presentAttempts`: the LIVE attempt first, every earlier one after it marked
`folded`. A running row whose `runId` names a live run also presents that run's thread first in `threads`, so the
agent line the card draws first is the live worker and never its dead predecessor (`agentRows[i]` is `threads[i]`).
A row with nothing live keeps the record's order and presents its newest attempt first.

A cut that resolves no row does not refuse and does not vanish: the journal gets one `spawn-orphan` line naming the
run, its tree and thread, every `#<id>` the brief named and why none of them was linked (`lib/row-attempts.js`
`orphanCut` / `orphanCutLine`), so the row it may have served can be reconciled without a hand edit.

## The row's run budget

A row may state `budget`: the run's wall-clock budget in whole seconds, filed and edited through the same doors as the
rest of the row (`add`, `edit`) and drawn as a `budget Ns` pill on the card's head when it names one. It is carried onto
the job at the cut as the job's `budget`, which is the number sent to the gateway as `run_budget` and the number
`lib/jobs.js` `budgetSecondsFor` judges the run's age by. A `SPAWN` line may state the same field with
`BUDGET <seconds>`, and the line governs when both state one.

A row that names none leaves the job's `budget` null, and the panel's `jobStallBudgetSeconds` (1800 by default) applies
exactly as it did before. The quiet window is unchanged: a run still has to be BOTH silent past the window AND older
than its budget before the reaper stops it, and the reap sentence quotes the row's own number when it has one.

A value that is not a positive number of seconds is refused by name at the door that was asked - `queue-budget` from
`add`/`edit`, `budget-not-positive` from the cut - with the value quoted. A hand-edited file carrying one reads as
"names none" rather than making the queue unreadable; the same module (`lib/run-budget.js`) answers all three readers.

## The three steers the panel gives a live run

A running row is steered by the panel in exactly three cases, and all three are decided by `lib/run-budget-steer.js`
and delivered by `Assistant.steerLiveRuns` from the panel's fifteen-second sweep:

| when | what the run is told | what the row records |
| --- | --- | --- |
| the row's scanned PR reads `MERGED` | stop, make no further edits or pull requests, and end the turn with a report naming the merged PR | `selfLanded: {at, runId, pr, state, by}` and `panelSteer: {kind: "merged", ...}` |
| the run is past its budget and nothing has been committed for 30 minutes | once: open the pull request, or open it and say in its body which case is unproven | `panelSteer: {kind: "budget", budgetSeconds, budgetSource, commitSeconds, ...}` |
| one tool call has repeated three times with the same input | once per run and input: read it once, kill it, or run the command in the foreground with a timeout, then finish | `loopSteers: [{kind: "loop", runId, key, tool, count, argument, ...}]` |

The budget is the row's `budget` when it names one and 45 minutes otherwise; the 45/30 pair is the panel's default and
not a decision the reader made, and `budgetSource` says which number was judged. A row that has not been steered, has
no tree row, has no PR, or whose last commit is inside the window is not touched: a progressing run is never steered,
and a commit date that cannot be read is not proof of a stall. `panelSteer` is keyed by the run id, so a run is steered
at most once while a re-issued run on the same row gets its own chance. The loop steer is keyed by the run AND the call
input, in its own `loopSteers` list, so a growing loop says nothing more after the first steer, a second loop on a
different input is still answered, and a loop steer never consumes the once-per-run record the merged and budget
steers rely on. The loop threshold is the detector's own (`lib/loop-wake.js` `loopSignals`: three repeats, or five for
the read-only helpers it already holds to a higher bar), so the steer and the wake cannot disagree about what a loop
is; the wake is still raised and keeps its wording. All three records are written by the panel only, read back
through `pickTask`, and absent on every row the panel has not judged.

THE MERGED PR IS ALSO THE PR THE DONE GATE READS, AND A PR THE ROW ONLY QUOTES IS NEVER JUDGED (queue rows 1735 and
1749). A row that records a landed pull request - `selfLanded.pr` above, a `reviewPr` watch, or a landing receipt
stamped with the row's id (`verify:landing --row <id>`) - is refused a `done` until that PR has a GREEN post-merge
receipt. A number in the row's reason, detail or title is read by nothing the gate judges: a brief cites pull requests
as evidence of a defect as often as it names its own landing, and row 1718's detail quotes PR #37 - an open run-branch
PR - so the gate refused its done for a missing receipt for #37 while its own PR 86 was MERGED and green.

THE PROSE IS THE LAST RESORT, and it only refuses (queue row 1749). It is read for a row that has no `reviewPr`, no
`selfLanded.pr` and no receipt written for its id; such a row is refused for MISSING LANDING EVIDENCE, and the sentence
names the three absent records instead of the quoted number, which no receipt is looked up for. Row 1735 measured the
old sentence - its detail quotes PR 86 as the case it documents, and the refusal read "names PR #86, and its landing
receipt is RED" because a same-numbered PR in the row's own repository had a red receipt on disk. The remedy is the
field, and the edit door now takes it: `POST /api/assistant/queue {action:"edit", id, reviewPr}` accepts
`<owner>/<repo>#<n>`, a bare number (read in the row's own repository) and the PR's URL, and reports the value it
stored. A row that quotes no PR at all closes untouched, so a research row is unaffected. A row whose deliverable is a
live INSTANCE instead of a repository closes on a fourth shape - `deliverable` plus `instanceReadback` - described in
"A row whose deliverable is an instance closes on a read-back, not on a pull request" under the closing rules below.

WHEN SEVERAL RECEIPTS NAME ONE ROW, ITS OWN GREEN ONE WINS (queue row 1749). A red receipt for a number that can never
be green again - a merge whose files were later deleted - must not answer for a row whose own landing is proved: a
green post-merge receipt stamped with the row's id is read first, and the red is read only when there is no green
record at all.

A LOOP IS JUDGED BY THE RUN'S TREE, NOT ONLY BY ITS CONSOLE (queue row 1184). A worker in the ordinary red-green
rhythm runs its test, edits a file, and runs the test again; the console shows the same call twice and then a third
time, while the tree is being written between the calls. The panel reads the newest file under a run's tree
(`lib/assistant/loop-watch.js`, `newestWriteInTree`, only for a live run whose console already shows a repeat, at most
once per 15s) and stamps it on the job as `treeWrite`. `loopSignals` then counts only the calls AFTER that write: a
repeat or cycle with a write between its calls has a shorter streak and, below the same bar, is no signal at all, so
neither the wake nor the steer fires. A notice that does fire names its evidence in the alert's `tree` row: `tree
quiet since <time>` with the newest write it measured, `tree moved <time>, quiet since <time> - the count restarted
there`, or `tree unreadable`/`tree not read` when there is no honest read - which never claims quiet. A run with a tree
but no usable stamp (missing, older than 30s, or followed by a write in the console) raises nothing on that pass: the
notice waits for the next read rather than guessing.

The steer itself is the same path a person's reply takes (`lib/jobs.js` `steer`, behind `POST /api/jobs/steer`): it is
injected at the run's next tool boundary, so the worker sees one message on its own turn and the panel never starts a
second run on the same files. A steer the gateway will not take yet is not recorded as given; the next pass tries again.

## The states

| state | meaning | written by |
| --- | --- | --- |
| `queued` | not started; the queue's own decision point | a reader, a failed settle, a released hold |
| `running` | a run is carrying it, or a run ended and the panel has not closed it | a link, a failed settle's predecessor, the settle's READY downgrade |
| `ready` | the tree's work is finished: the branch is pushed, the PR is open and mergeable, and the wait is the reviewer's | the settle only |
| `parked` | held on a testable condition or a person's decision | a reader or the assistant |
| `done` | the closing rule proved it finished | the settle, or a reader |

`abandoned` is not a sixth stored word. It is a person's named decision recorded on the row (`abandoned: {reason, at,
by}`), drawn in place of the state word exactly as the waves lane draws it. A row can be parked or done AND named
abandoned; the waves gate treats a named abandonment as closed and a bare one as a status word that closes nothing.
This is why `TASK_STATES` lists five values and the reader's six words are five states plus that record.

READY is the one state a person cannot write through `POST /api/assistant/queue`: it claims a push, a PR and a
mergeable read nobody pressed. `setTaskState` refuses it by name. A reader who wants a ready row back in play moves it
to queued, running, parked or done.

## READY: how long, and how far behind

The settle writes `readyAt` on the transition, once. `decorateTasks` derives `ready.forMs`, `ready.forLabel` and
`ready.behind` from it and the scanned row's count against the base. The queue card's READY chip, the digest line and
`queueCounts.ready` all read the same facts. A row whose `readyAt` is absent reads `unknown`, never zero.

READY needs all three:

1. the branch is on the remote (`remoteBranch === "exists"`, never `unknown` or `gone`);
2. the pull request is OPEN;
3. GitHub's own answer reads `mergeable: MERGEABLE` with a merge state that is not `DIRTY` or `CONFLICTING`.

A host whose list does not carry mergeability (Bitbucket Server) answers null, and null is never "mergeable": that row
stays running rather than claiming a READY it cannot prove.

A row that was READY and is no longer goes back to `running` with the fact that changed - a PR closed or made
unmergeable, a branch gone from the remote, a live round, or an assembly still owed. Running with no live run is the
STALE verdict the assistant acts on, which is the honest door out of a wait that ended badly.

## The closing rules

### A turnover row is done when the PR reads MERGED and the base moved past the cut point

`verdict` MERGED alone is not enough. The settle reads `baseMovedFor`: the row's base ref (`row.baseRef`, often
`origin/main`) against the sha the parent resolved to at the cut (`row.parentSha`). `moved !== true` refuses the close
by name, with the sentence the reader gave: a PR word the base never took is the stale claim this rule exists to stop.
A row with no recorded cut point answers `moved: null` and does not close.

### A cached MERGED verdict whose head has moved is re-read first

`scan.js` stamps `verdictHead` when it computes a verdict, and `store.js` carries it beside an inherited verdict and
marks `verdictStale` when the branch tip no longer matches it. `staleVerdict(row)` is that comparison (or the store's
own flag). A stale claim goes to `prReadFor`, the host's PR read, and the row closes only when the fresh answer reads
MERGED at the branch tip. A re-read that answers OPEN can still make the row READY; a re-read that answers nothing
leaves it open with the stale sentence on its reason.

### A research child closes in its parent, exactly as an implementation child does

The spec names research and implementation together: a child tree's DONE is its commit in the parent's tree by
content (tree equality or cherry patch-id), with the parent branch on the remote. A research tree pushes nothing of
its own, so a local commit alone is not a landing and never closes a research CHILD.

### A research row cut at the root closes on its own note, never on the base

A research tree cut at the repository root records the project's base as its parent - `main` or `master`, the branch
it started from - because the cut book has no word for "no parent". That parent carries nothing: the tree's work was
never meant to land in it, and a research tree pushes nothing, so a content proof against the base can never hold and
the row would refuse forever with "its commit is not in main". So a research row whose recorded parent IS the base
(the bare `main` or `master`, the row's own measured base branch, or that base with its remote on it) is settled as a
row with NO parent: it closes on its own local commit, with the reason naming the sha and the note path
(`local commit only (research) <sha> - note <path>`); a tree that holds no commit closes on the note path the row
names in its `files`, with the reason naming it (`local note only (research) <path> - the tree holds no commit, so the
note is the proof`); a row with neither is refused with a plain reason, and never closed on silence. The note is the
prose the tree wrote, read by `lib/note-path.js` from the files the branch's commits changed (the report first, then
the research note). Implementation rows are untouched: a base parent is still read there as the row says it.

### An implementation child is done when its commit is in its parent's tree, with that branch on the remote

An implementation child never opens a PR and never lands. `childLandedFor` proves the content with
`landed.js` `judgeLanded` (ancestor, identical tree, then patch-id) against the recorded parent branch, and requires
`parentRemote === "exists"`. A parent that exists only on this box is not a landing: it can be the only copy. A legacy
implementation row with no recorded parent falls through to the ordinary PR rule, which is the only answer it can give.

### A row with children cannot read done while any child is not in its tree

`childrenFor` returns every child with its `landed` proof. One `landed !== true` refuses the close, by name, and names
the first child that is not there. A child's own row reading done is not the proof; a row that reads done without it is
drawn as running in `children[]` with the reason. The gate sits in front of every close: review, research, PR and
turnover.

### A row with a round cannot read done while the assembly is owed

Unchanged: `roundOwesAssembly(t)` leaves the row alone. A live round is settled by its own stage runs and the driver's
assembly, not by one stage tree's PR.

### A row whose deliverable is an instance closes on a read-back, not on a pull request

The three records the done gate accepts are a pull request, the panel's record that one landed, or a receipt about one -
and a row whose work landed in a live INSTANCE has none of them and never will. Row 1741 is the measured case: its
deliverable is five workflow rows imported onto the DEV n8n instance, nothing in a repository, and its done was refused
with "it records no reviewPr, no selfLanded.pr and no landing receipt written for row 1741" while the work was finished.
The model has a fourth shape for it, carried in two fields:

| field | what it says | example |
| --- | --- | --- |
| `deliverable` | what the row's work delivers: `"instance"` for work that landed in a live system, `"repo"` for work that lands as a commit; absent reads as a repository row | `"instance"` |
| `instanceReadback` | the named, re-checkable read-back: `{system, objects[], at, command}` | below |

THE DECLARATION IS THE ROW'S OWN WORD, and it is a named field rather than an inference. `project` cannot carry it - row
1741's project is `n8n-workflow`, a repository, and the DEV instance is exactly what its row delivers - and `kind`
cannot either, because a row's kind names its TREE (turnover there) and a turnover tree lands by pull request as it
always did. So neither is guessed: a row without `deliverable: "instance"` is judged as a repository row, exactly as it
was before the field existed.

THE READ-BACK IS FOUR FACTS OR NONE: the **system** the work landed in, the **objects** touched with each one's version
or signature, the **moment** of measurement, and the **command** that reproduces the read. The point is not to vouch for
the claim but to hand a later reader the thing to RUN, which is why a read-back with no command is not this shape - it
is a claim with a timestamp. A partial one reads as absent in the schema (which also reads a hand-edited file) and the
edit door refuses it by name, with the facts it is missing, while the author is still there to supply them.

A worked example, the write that closed row 1741's shape of row:

```json
POST /api/assistant/queue {"action":"edit","id":1741,"deliverable":"instance","instanceReadback":{
  "system": "DEV n8n instance (n8n.prog.sefl.com)",
  "objects": [
    {"ref": "poc-stage-1", "version": "v7 / updatedAt 2027-01-01T11:40:12.000Z"},
    {"ref": "poc-stage-2", "version": "v4 / updatedAt 2027-01-01T11:41:03.000Z"}
  ],
  "at": "2027-01-01T11:45:00.000Z",
  "command": "curl -s -H \"X-N8N-API-KEY: $N8N_KEY\" https://n8n.prog.sefl.com/api/v1/workflows?limit=250 | jq -r '.data[] | select(.name|startswith(\"poc-stage\")) | \"\\(.name) v\\(.versionId) \\(.updatedAt)\"'"
}}
```

and the note the close then writes into the row's detail, so the record itself says what was read and how to check it:

`instance read-back: DEV n8n instance (n8n.prog.sefl.com) - 2 objects read back (poc-stage-1 v7 / updatedAt ..., poc-stage-2 v4 / updatedAt ...), measured 2027-01-01T11:45:00.000Z, reproduced by: curl -s -H "X-N8N-API-KEY: $N8N_KEY" https://n8n.prog.sefl.com/api/v1/workflows?limit=250 | jq ... The row closes on the instance, not on a pull request - re-run that command to check it.`

WHAT THE FOURTH SHAPE DOES NOT DO. A repository row with no PR is still refused for MISSING LANDING EVIDENCE in the
same words, and a repository row that carries an instance read-back is refused too: the shape cannot be smuggled across
kinds, because a read-back proves a live instance and a repository row's landing is a merge read back at origin/main. A
row that declares an instance and also names a pull request still has that PR judged by the receipt rule, so a
merge-shaped close proves exactly what it proved. And an instance row with no usable read-back is refused with a
sentence naming the four facts it lacks - the gate did not become "a reason is present".

## The reap refuses a tree its owning branch does not share with the remote

`lib/steward.js` `deletable` now requires, for a tree landed in its parent, that the parent branch read `exists` on the
remote (`entry.parentRemote`). A parent that exists only locally, or one the board never scanned, leaves the child's
tree and the parent branch as the only copy of that work. LANDED in main is unchanged, and a guessed parent still never
deletes.

## Where the rules are enforced

- `lib/assistant/queue.js` - the five words, `TASK_READER_STATES`, `readyAt`, the READY refusal in `setTaskState`, and
  `linkTaskRun`'s write of the tree walk (`trees`), plus the two fields of the fourth landing shape (`deliverable`,
  `instanceReadback`), their edit branches and their by-name refusals.
- `lib/landing-receipt.js` - the landing shapes and the done gate: `doneReceiptRefusal`, the three PR records, and the
  fourth shape's `deliverableOf`, `normInstanceReadback`, `instanceReadbackOf`, `instanceNote` and its two refusals.
- `lib/row-trees.js` - `normTrees`, `noteTree` and `noteLanding`: the walk's schema and its two writers' one rule.
- `lib/assistant/queue-read.js` - `staleVerdict`, `readyProof`, `readyFacts`, `childrenOf`, `childrenRefusal`, and the
  settle's closes (each close appends the landing entry to the walk).
- `lib/assistant/queue-ops.js` - `childrenReader`, `readOnce`, `treeLandedReader`, `childLandedFor`, `prReadFor`,
  `baseMovedFor`, and the sweep that replays them.
- `lib/assistant/landed.js` - `baseMoved`, and `localCommit`'s `note` (the prose the branch wrote).
- `lib/note-path.js` - `notePathOf`: which path a research row names as its note.
- `lib/project.js` - the PR brief's `headRefOid`, `mergeable`, `mergeStateStatus`, `baseRefName`.
- `lib/scan.js`, `lib/store.js` - `verdictHead` and `verdictStale`.
- `lib/steward.js` - `parentRemote` and the delete rule.
- `public/board/queue-row.js`, `public/board/queue-detail.js`, `public/queue.css` - the marker, the word, the READY
  chip and its styles.
- `public/core/waves-lane.js` - the five member words and a lane that folds to ready.

## The tests that pin it

| file | what it pins |
| --- | --- |
| `test/queue-row-model.test.js` | the five words, `readyAt`, READY on a pushed branch with an open mergeable PR, READY refused on gone/unknown/unmergeable, READY close only with the base moved, the stale MERGED re-read (OPEN, silence, MERGED at the tip), the children gate and its named refusal, an implementation child in a remote parent, a research child in a remote parent (and the local commit that does not close it), a research root with a committed note, a research root with a named note and no commit, a research root with neither (the refusal), the base parent that is not a carrying parent, the note-path picker, the local-parent refusal, and `childrenOf`'s five fields |
| `test/steward.test.js` | a tree landed in a LOCAL parent is not deletable; the pushed-parent class is |
| `test/assistant-queue.test.js` | the older settle rules still hold: research commit, review PR, failed run requeue, no-tree close |
| `test/assistant-queue-ui.test.js` | the READY marker and word, beside the other four |
| `test/assistant-queue-pane.test.js` | the pane's explainer names READY |
| `test/queue-thread-trees.test.js` | the per-agent facts carry the PR's own merge fields |
| `test/queue-row-trees.test.js` | a cut appends one walk entry, a re-link in the same tree appends nothing, a second cut appends in order, a row with no `trees` reads and reuses its `worktree`, the schema's cap and path drop, and the landing entry's `landed at <sha>` (and no duplicate on a re-run) |
| `test/waves-lane.test.js` | a member's word is drawn from the same five |
| `test/instance-readback-gate.test.js` | the fourth landing shape: an instance row with a read-back closes and the note names system, objects, moment and command; an instance row with nothing is refused naming the read-back and its four facts; a repository row with no PR is refused in the same words it always was (and the shape never appears in that sentence); a repository row carrying only a read-back is refused, both as a pure gate and through the real POST door; the edit door refuses a partial read-back and a word that is neither kind by name, writing nothing; and a green post-merge receipt still closes a PR-shaped row |
