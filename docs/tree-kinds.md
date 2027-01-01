# Tree kinds, parents and the cut

The one page that states the model the panel cuts by, the refusals that hold it, the two done rules a research tree
needs, and the tests that pin it. It replaces the older "three kinds" prose where that prose disagreed: a kind is now
**stated on the line**, never derived from a brief. The three words a cut's comments must keep apart (turn, task and
tree) are defined with one example each in [queue-row-model.md](queue-row-model.md#the-three-nouns).

## The model

- **Every tree is cut from a named parent and has exactly one kind.** The parent is recorded at the cut
  (`lib/jobs.js` `rememberParent`, `logs/branch-parents.json`); the kind is the word below.
- **The kind is stated, never guessed.** Every SPAWN that cuts carries `KIND research|implementation|turnover`. A line
  with no KIND is refused by name with those three words as the remedies. `planCut` only validates the word
  (`lib/branch-kind.js`); the brief is not read.
- **The root may be research or turnover, never implementation.** That is the ONE shape a cut refuses. A stated
  implementation or research under ANY parent kind is legal and is **never re-pointed** at another branch: the parent's
  kind is a picture, not an answer.
- **Turnover is the feature container.** The tree standing on a turnover branch, cut from the project's base under the
  project's turnover policy, registered under the project's turnover list, named in the family. A **lone turnover is
  this same tree**: a row whose work needs no children cuts the container itself and the worker works ON it. There is
  no one-off sub-kind.
- **A turnover landing runs ON the container.** The landing row's worker starts in the container it owns, and the
  unlanded commits the container carries are a fact the pre-flight reports, never a refusal: `GET
  /api/assistant/spawn-check` answers `ok: true` with a `tree-unlanded` note naming the branch and the count. Only a
  live run in the tree, uncommitted files, or a base main has left far behind refuse it. The child-at-the-tip cut is
  the workaround this replaces.
- **A CONTAINER THAT HAS LANDED IS NOT A CONTAINER.** The cut refuses a KIND turnover line whose feature branch main
  already carries and has moved past (`turnover-landed`), and the pre-flight answers the same sentence before the line
  is written: a `turnover` row (or `kind=turnover`) is asked what its project's turnover branch for that key is, and
  answered by name when git says it landed. `cutRefusalFor` (`lib/spawn-check.js`) is the one function that picks the
  reason for both doors, so a check cannot answer ok for a container the cut has already refused (queue row 1764).
- **Children are optional, and addable at any time.** Any tree may gain children; a child's kind is whatever its own
  line states. The one-per-feature ask still governs a new container under the project's `ask` / `one-per-feature`
  policy.
- **Research never lands unless lifted.** Local only: it commits, is copied out and released.
- **Implementation merges into its parent's branch.** Local only: it is cut from the branch it merges into, and never
  pushes without a per-tree grant.
- **Turnover lands by pull request** as the container, under the project's landing policy.
- **No rung.** A tree carries no pipeline; a task carries its stage sequence on its queue row.
- **A PIPELINE'S STAGE TREE IS NOT A SPAWN'S.** A lane, a join or a chain stage is cut by the panel out of the driver's
  own request (`lib/assistant/queue-ops.js` `cutPipelineTree`), not by a line a person wrote: it records NO kind (the
  record a pinned lane cut has always written) and asks no kind question, even at pipeline start where it has no block
  base to pin to and its cut is what supplies one. `Jobs.makeWorktree` is told this with `stageCut: true`; every other
  cut that is not pinned to a commit is a person's SPAWN and must state a KIND.

## The SPAWN line

```
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [BUDGET <seconds>] [<task id>] [ROW <row id>] <project> | <brief>
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [BUDGET <seconds>] FROM <parent ref> [<task id>] [ROW <row id>] <project> | <brief>
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [BUDGET <seconds>] IN [<task id>] [ROW <row id>] <tree> | <brief in that tree>
```

`KIND` is read wherever it sits among the markers, and it is required on every SPAWN that cuts. A `SPAWN IN` starts in
a tree that already stands: it may state the word, and a record with a different kind refuses it by name, because a
tree keeps the kind it was cut with. The reader's own **New agent** card states `research` for them: it has no kind
control, and a card's run is a tree of its own that never lands unbidden.

`BUDGET <seconds>` is the run's wall-clock budget, and it is the same field a queue row carries: the number the cut
sends to the gateway as `run_budget` and the number the quiet reaper judges the run's age by (queue row 915). A line
that states none uses the row's own `budget`; a row and a line that both state one let the line govern, because a brief
written for a long build must not be overruled by a number filed before the length was known. Both absent means the
panel's `jobStallBudgetSeconds`, 1800 by default. A word that is not a positive number of seconds refuses the line by
name, with the value quoted.

**The `<task id>` is read against the asking assistant's queue, and no other.** A row id is a number in ONE
assistant's queue, so `#872` in Assistant #3's queue and `#872` in Assistant #2's queue are two different tasks with
two different trees. A cutting line resolves its id in the queue of the assistant whose turn wrote it; a line naming
an id its own queue does not hold is refused by name, and the refusal prints the row and the tree of every queue that
does hold it, so a reader can see which tree the line would have taken. An id that cannot be scoped (an assistant the
panel does not have, or none named at all) never chooses a tree. The same rule follows the id past the line: the
permission card a turnover or fresh-base cut parks on restarts the asking assistant's row, a replayed SPAWN reads its
debt's row from the queue that wrote it, and the campaign key a row's cut files under carries the assistant itself
(`task assistant-2#12`) - so two assistants' row 12 are two campaigns with two containers, and a project entry filed
the old way (`task 12`) is still answered by its own row's qualified key, with the container's recorded row deciding
whether that entry is the asking assistant's.

**The qualified spelling is read on the line too.** The panel writes a row id as `task <assistant>#<id>` wherever it
quotes one (the campaign key, a remedy's note, the sentence that an id exists in two queues), so the grammar reads that
spelling back: `SPAWN task assistant-3#12 demo | …` and `ROW assistant-3#12` both parse, and the assistant named in the
id travels with the row. It names THIS assistant when it is the one carrying the line out - so an id that exists in two
queues can be written unambiguously - and it is refused by name when it names another assistant's queue, because the
reader's rule is that an id names a row in the queue of the assistant carrying the line out. Read as a project name, the
same spelling was refused `unknown project`, which is how two independent queues could refuse a line that is legal.

**`ROW <id>` links the row without making the id the campaign key (queue row 891).** A leading task id is two things
at once: the row the panel writes at the cut, and the campaign key `task <assistant>#<id>` the cut files under. When
that key is already a campaign another project files, a line cannot carry the id, so its cut was keyless and the row it
answered stayed `queued` - no thread, no tree - while the run was live (measured 2026-12-03 on rows 880, 886 and 887,
each linked by hand afterwards). `ROW <id>` is the link on its own: the cut is keyless exactly as a line with no id is
(no `task` branch, no campaign owner looked up), and the row is written with the same linking write an
id-carrying SPAWN performs - thread, run id, worktree, `running`, started_at and the cut receipt, in one record - at
the same moment, so the row and the card cannot disagree. The id is read against the asking assistant's queue only,
and it refuses by name when the row is done, parked, in another assistant's queue, or already carried by a live run;
the remedy names the token. A line that writes both (`SPAWN #12 ROW 34`) names two rows and is refused (`row-two-ids`)
rather than one of them being chosen. A brief's words are never a link: a row is linked only when the line writes the
token.

A container branch named on the cut (`turnoverBranch`) is the answer, not a question: the project's turnover policy has
nothing left to ask. A cut on a project with no recorded turnover policy is free, exactly as its branch policy is.

`SPAWN FROM` names a **branch**, never a commit. `FROM origin/main` is a named landing cut and records its parent as
`main` - that is what makes the kind, the chart and the worker's landing paragraph work. `FROM <sha>` is refused: a
sha has no branch name, so it has no parent record and no kind.

A `KIND turnover` cut that has to ask first (`ask` / `one-per-feature`) names the container tree on the question, and
the line's debt records that tree while the question waits: `spawnIntents[].tree`, so a boot cannot read a line whose
cut is still in flight as a treeless landing. The allowed answer cuts the container and starts the worker on it - with
the row the line named when it named one, on the container itself when it named none. A `SPAWN FROM` debt that names
no tree stays owed on the boot replay; it is never settled `landed` for naming none.

## The refusals, worded once

The sentences live in `lib/branch-kind.js` (`kindMissingRefusal`, `kindUnknownRefusal`,
`implementationAtRootRefusal`), so a card, a journal line and a doc quote one wording.

| code | when | the reader sees |
| --- | --- | --- |
| `kind-missing` | a cutting SPAWN with no KIND | "the SPAWN states no KIND ... every SPAWN carries `KIND research`, `KIND implementation` or `KIND turnover`" |
| `kind-unknown` | `KIND <word>` that is not one of the three | "`KIND <word>` is not a kind - the three words are research, implementation and turnover" |
| `kind-mismatch` | the row states one kind and the line another | the line governs: "#<id> is filed as a <row> tree, but the SPAWN says `KIND <line>` ..." - the row is refused by name |
| `implementation-at-root` | `KIND implementation` with a main parent | "an implementation tree cannot stand at the repository root (<parent>) ... Cut the feature container itself with `KIND turnover`, or name its turnover branch" |
| `turnover-child` | `KIND turnover` on a child's ＋ press | "a child cut is research or implementation, never turnover ... turnover is the feature CONTAINER's own kind: cut it from the branch's chart row or with `SPAWN KIND turnover`" |
| `row-two-ids` | a line names a leading task id and a different `ROW <id>` | "this SPAWN names two rows: #<id> leads it and ROW <id> follows ... name one row" |
| sha pin | `SPAWN FROM <sha>` | a commit a branch CARRIES is accepted, and that branch is recorded as the parent; a commit no branch carries is refused: "`SPAWN FROM <sha>` names a commit no branch carries ... Name the BRANCH ... or the REMOTE that carries it" |

A row with no kind is advisory only: the line's word stands and nothing is compared.

## A fresh base before a cut from main

Before a plain cut from main, the panel fetches the project's remote and compares the checkout's main with its upstream
(`lib/fresh-base.js`):

- clean and behind: fast-forwarded automatically, and the cut starts at the tip;
- level, or ahead with its own commits: the cut goes ahead on the base the checkout has;
- dirty or diverged: the permission card, with three routes - **stash and fast-forward**, **cut from the remote**, or
  **cancel**. The row parks on the card and the answer restarts the same cut; `cut-from-remote` never touches the
  checkout and cuts from `origin/main` instead.

A repository with no remote, or a fetch that cannot run, skips the check: a cut must not stop because a fixture has no
upstream.

## The backfill's reading of a brief

`inferKindFromBrief` (`lib/branch-kind.js`) is the reading a brief gets when nothing states a kind, and no live cut
reads a brief: `planCut` validates the stated word, and the backfill (`lib/branch-kind-backfill.js`) does not call it
either, because a backfill writes only what the evidence states. It answers one of the two child kinds:

1. **A review verb makes it research, whatever else the brief names.** The words are review, reviews, reviewed,
   reviewing, audit, audits, audited, auditing, inspect, inspects, inspected, inspecting, critique and read-only. The
   PR, the merge, the push or the version bump a review brief names is the OBJECT being reviewed, not work to land, so
   `Review IT/sales-web PR 3` reads as research even though it names a PR.
2. **Otherwise a code or landing word makes it implementation** - one of the code verbs (implement, fix, add, change,
   refactor, patch, rename, upgrade, wire, build, test), a landing verb (land, push, PR, merge, ship, release, version
   bump), a file path with a known extension, or a commit. `land PR 12`, `fix lib/x.js` and `push the branch` all stay
   implementation.
3. **Anything else is research.** `Research the seam` and `What is the difference between the two kinds?` are research
   even though they mention the code.

A review tree is already refused a push and a PR by the tree-kind refusal in `lib/push-permissions.js`, with no
permission card offered.

## Research done is a local commit

`settleTasks` (`lib/assistant/queue-read.js`) used to close a running row only when its tree's PR read MERGED, so a row
with a worktree and no PR could never finish. A row whose tree's RECORDED kind is research now closes on a LOCAL
COMMIT:

- the run on the row's thread has ended `done`, and
- the tree's branch holds at least one commit its parent does not, read by `lib/assistant/landed.js` `localCommit` with
  the same two proofs `judgeLanded` uses (tree equality, then `git cherry` patch-id), never by an ahead-by-N count, and
- the row is marked done with the reason `local commit only (research) <sha>`, or
  `local commit only (research) <sha> - note <path>` when the commits wrote a note.

No PR is read and none is required for that row. A research row cut at the root, whose recorded parent is the
project's base, is settled as a row with no parent: the base carries nothing, and the note is the work. A tree with no
commit closes on the note path the row names in its `files`, and a row with neither is refused with a plain reason
(`docs/queue-row-model.md` states the rule and both refusals).

## A review row's done is the reviewed PR

A row that reviews somebody else's pull request carries one optional field, `reviewPr`, shaped `<owner>/<repo>#<n>`
(for example `IT/sales-web#3`). While a row names one, that PR is the only authority on its done:

- the row closes only when the reviewed PR reads MERGED (through the PR field the board already stamped with
  `lib/project.js` `prFor`), with the reason `its reviewed PR <owner>/<repo>#<n> reads MERGED at <sha>`;
- while the PR reads OPEN or CLOSED, the row stays running and stale, and its reason names the PR and the head sha it
  is waiting on (`IT/sales-web#3 reads OPEN at <sha> - a review row closes only when the reviewed PR reads MERGED`).

The wait is the assistant's own park write, with the reason `WAITING ON <coder|reviewer> - <repo>#<n> at <sha>`;
`settleTasks` never parks on its own. The coder's new head is what wakes the row: the reason is rewritten when the
PR's state or head moves, and a coder who pushes again re-opens the same wait with the new sha.

A review row that names no readable PR is not closed on silence. The panel closes it only on MERGED, so a PR it cannot
read leaves the row running until the PR reads MERGED or a person closes the row.

## Where the model is enforced

- `lib/branch-kind.js` - the three words, `rootBranchName` (`main` and `origin/main` are the root), `planCut`
  (validation only), the refusal sentences, and the review words the backfill reads (`reviewSignal`).
- `lib/assistant/actions.js` - the `KIND` token and the grammar line every assistant preamble carries.
- `lib/assistant.js` - the missing/unknown word and the row mismatch, refused before anything is cut.
- `lib/assistant/apply.js` - the refusal card a harvest raises instead of a failed run.
- `lib/jobs.js` - `namedStartRefOf` (sha refusal, `origin/main` recorded as `main`), `makeWorktree` (validated kind, the
  turnover container cut, the fresh-base step), `rememberParent` (the record).
- `lib/fresh-base.js` - the fetch, the comparison, the fast-forward and the card's two write routes.
- `lib/features/spawn.js` - a `SPAWN IN` checked against the standing tree's record.
- `lib/turnover-ask.js` - `rowScope`: the asking assistant's queue is the only queue a parked cut's row is read from;
  an id that cannot be scoped refuses and names the queues that hold it, with their rows and trees.
- `lib/spawn-check.js` - `rowRefusal`: a foreign id is refused with every queue that holds it, each row and its tree.
  Also the four reasons both the pre-flight and the cut answer with, chosen by `cutRefusalFor`: `treeKindRefusal` (a
  standing tree keeps its recorded kind) and `turnoverLandedRefusal` (a landed turnover branch is not a container),
  beside `laneRefusal`, `treeCapRefusal` and `rowRefusal`. `turnoverLandedRefusal` names the act that clears the
  refusal (`git push origin --delete <branch>`, or the local delete when the branch was never pushed) and says whether
  the project's turnover list still names the branch, so an operator is never sent at a field that is already empty
  (queue row 1794).
- `lib/assistant/landed.js` - `localCommit`: the commit a branch holds that its parent does not.
- `lib/assistant/queue-read.js` - `settleTasks`: the research done rule, the review wait, `parseReviewPr`.
- `lib/assistant/queue.js` - the row schema: `reviewPr` and the settle's `reviewWait` record.
- `lib/assistant/queue-ops.js` - the two reads the sweep hands the settle: the local commit and the reviewed PR.

`tools/backfill-branch-kinds.mjs` keeps its heuristics for trees cut before the kind was stated: it is the one place a
brief is still read for a kind, and it writes `statedKind: null` with a `by` that names the backfill.

## The tests that pin it

| file | what it pins |
| --- | --- |
| `test/branch-kind.test.js` | the three words, `rootBranchName`, `planCut`'s three refusals, and that a stated research/implementation under any parent is legal and un-re-pointed |
| `test/branch-kind-inference.test.js` | the backfill's reading: a review brief is research, a landing brief is implementation |
| `test/spawn-kind.test.js` | a SPAWN-cut tree records the line's stated kind and its parent; a line with no KIND is refused by name; a row/line mismatch is refused in the row's name |
| `test/spawn-from.test.js` | the `FROM <ref>` line and grammar, the parent record, the sha refusal, `origin/main` recorded as `main`, and the `KIND` token in the preamble |
| `test/fresh-base.test.js` | the pure decision and the git read: current, ahead, fast-forward, dirty and diverged, and the card's two write routes |
| `test/landing-cut.test.js` | a stated implementation at the root is refused; a stated turnover cuts the container itself |
| `test/turnover-landed-container.test.js` | a landed container is refused by the cut and by the pre-flight in one sentence, the delete named; the same project cuts once the branch leaves the remote; an unmerged container is allowed and written to the list; a merged local-only container is refused with the local delete |
| `test/backfill-branch-kinds.test.js` | the backfill's heuristics are unchanged and write a null kind with a reason |
| `test/spawn-row-scope.test.js` | a spawn id is read against the asking assistant's queue: two queues resolve to that row, a foreign id refuses naming both rows and both trees, a unique id is unchanged, a keyless line still cuts, and the card answer and the campaign key obey the same scope |
| `test/assistant-queue.test.js` | a research row closes on its commit, a review row waits on OPEN and closes on MERGED |
