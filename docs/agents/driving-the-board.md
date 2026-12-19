# How this board is driven

One page for the rules a worker or an assistant needs before it touches a row, a tree or a
branch. Every section is short on purpose; the deeper pages are named at the end. A brief and
this page can disagree, and the disagreement is always resolved the same way: the row's LANDING
block and this page govern, the brief's prose is advisory, and a real conflict is a clarify.

## The landing rule

The reader's words:

> only the kind: turnover branches can be landed. The children can be Implementation or Research
> kind, but they need to be merged up into the parent worktree which could be any kind, but if
> its not a Turnover kind then it would need to be rolled up again.

Three sentences to act on:

1. A pull request is opened only from a turnover-kind branch.
2. A child of implementation or research kind is merged up into its parent worktree, and is
   never opened as its own pull request.
3. A parent that is not itself turnover is rolled up again, until the work reaches a turnover
   branch.

The merge up is local: it is not a push and it is not a pull request. The push, the gate and the
request happen once, on the turnover branch. What that request then does belongs to the project
(`lib/landing-policy.js`): `self-merge` opens it, lands it with `npm run land:pr`, reads back
MERGED and proves the touched files on the landing branch; `pr-only` opens it and parks the row
on the reviewer with the request and its head sha.

## The nouns

| noun | what it is | who may write it |
|---|---|---|
| **row** | one queue row: a unit of work in ONE assistant's queue, with its own state, thread, tree and `files` field | the assistant that owns that queue, plus the panel's settle, which alone writes READY; a reader may move it to queued, running, parked or done |
| **wave** | an ordered, gated group of rows inside one initiative; it stores no member list, because membership is the row's own wave id | the assistant filing the card, through the queue edit that names the wave; the creator decides the wave |
| **initiative** | the board's name for one piece of work, which can span projects and assistants; it holds attached trees and waves | the panel's own routes only. Never by hand |
| **turnover branch** | the feature container: a branch cut from the project base under the project's turnover policy and registered in the project's turnover list | the container's own worker, which merges the children in, runs the gate and pushes |
| **child** | a tree cut from a parent's branch, of research or implementation kind | its own worker, which writes its own tree and its own branch only, never the parent's tree, index or HEAD |

A row id is a small number every queue reuses: it names a row in ONE assistant's queue, so never
join on a bare id. Carry the owner with the tree path, because the same number in two queues is
two unrelated pieces of work.

## The three kinds

Every SPAWN that cuts states one of three words, and the word is required:

| kind | what it is for | where its work goes |
|---|---|---|
| `research` | answers a question; it commits, is copied out and released | nowhere: it never pushes and never lands unless it is lifted |
| `implementation` | changes code in a child of a feature | merged up into its parent worktree, locally; it never opens a pull request |
| `turnover` | the feature container itself | a pull request from the turnover branch, under the project's landing policy |

A line with no KIND is refused by name, with the three words as the remedies, and a line whose
word disagrees with the row's own kind is refused in the row's name. A review is research: the
PR, the merge or the version bump its brief names is the object being reviewed, not work to land.

Why an implementation may not stand at the repository root: its work lands by being merged into
a parent, and at the root there is no parent branch to merge into and no feature to open a
request from, so the work would have nowhere to go. The cut refuses it by name
(`implementation-at-root`) and offers the two remedies, cut the feature container itself with
`KIND turnover`, or name that container's turnover branch.

## The lane rule

One worker per file. The lane compares this row's `files` against the files of every live row,
and the row's `files` field is the only source of scope. The cut's refusal and the digest's
`SKIP:` are one sentence from one predicate, so a row the digest skips cannot be cut.

The brief's prose is advisory. A path named only to forbid it does not reserve it: a brief that
warned "do not touch lib/a.js, row 1090 holds it" reserved that file and refused the cut on its
own warning (row 1092). A genuine mention in prose can still be read as a touch, so name no file
you do not intend to touch, and put the files you do intend to touch in the row. The reading is
one way: a prohibition can only drop a path the prose named, never add one, and it never lifts
the refusal for a file the row itself claims.

An overlap is a decision, never an assumption. An explicit overlap record stores who allowed it,
which holder and which file, and that record turns the refusal into a note. One exception covers
one holder and one file: it is not a blanket waiver.

## The budget, and the suite ceiling

A row may state `budget`, the run's wall clock budget in whole seconds. It travels to the run at
the cut and is the number the reaper judges the run's age by. A SPAWN `BUDGET` governs when the
line and the row both state one, and neither means the panel's default, 1800 seconds. A run is
reaped only when it is both silent past the quiet window and older than its budget.

The suite ceiling is twenty minutes. A suite run past it is cancelled and answers nothing, so
the gate is `npm run test:changed` plus the row's `verify:<surface>`, and `npm run test:full`
only when the row asks for it or a turnover branch is landing. A report says what was run and
what it answered, never a suite it meant to run.

`test:changed` carries two checks of its own, before it selects a test file: the absolute-paths
gate the pre-push hook runs, and the css split's origin half (a rule edit needs a receipt). Both
are about the whole tree, so the selection rule could never reach them, and both were right but
unconsulted until row 1280 wired them there. `npm run verify:landing-gates` runs the same two.

## Where the truth lives

The job store and the pull request. Not the digest, not a card's status word, not a worker's own
summary.

- The digest is derived on every read and can lag. It showed a cut row as queued with no thread
  while the run was live, and an assistant reported a working spawn as failed. The job store
  knew the run was running.
- A card's status word is a claim about the last read, not a fact about now. READY itself is
  written only by the settle, from a pushed branch, an open request and a mergeable read.
- A worker's summary is a self-report. It is evidence of what the worker believes, not of what
  the repository holds.
- Read it back: the queue read for the row, the job read for the run, the pull request for the
  merge, and the tree at its recorded parent for a child.

## Ask, do not guess

When a decision belongs to the reader (a landing policy, a budget, a scope change, which of two
designs), raise a clarify card with up to four choices, the recommended one first, and say what
happens under each. The answer comes back into the same turn, so the work continues rather than
stalling. A worker blocked on an ambiguity raises it early instead of inventing an answer, and an
assistant that guesses must say it is guessing.

A progress report is not a question, and a question is not a decision the assistant is allowed
to make for the reader. Ask once, in one sentence, with the choices the reader can pick.

## Three measured failures this page exists to stop

1. A brief said "do NOT land" while the row's LANDING block said self-merge. Two workers landed
   their own pull requests, and the second forced a sibling to resolve a dependency file in a
   rebase. The landing block was the policy; the prose was not.
2. A brief named a file only to forbid it, and the cut read that as a reservation, so the worker
   was refused the file its own brief had warned it away from (row 1092).
3. A digest showed a cut row as queued with no thread, and an assistant reported a working spawn
   as failed, then cut a second tree for the same work.

## The deeper pages

- The kinds, the cut and every refusal: [tree-kinds.md](../tree-kinds.md).
- The row after the cut, its five states and its closing rules: [queue-row-model.md](../queue-row-model.md).
- A finding that is not work, and the one press that makes it a row: [bugs.md](../bugs.md).
- The flow, one worker per worktree and the parent as the only merger: [turnover-workflow.md](../turnover-workflow.md).
- Cutting a child and rolling it back: [child-worktrees-and-rollups.md](../child-worktrees-and-rollups.md).
- Initiatives, waves and the per-assistant id hazard: [initiatives-and-waves.md](../initiatives-and-waves.md).
- The board as a reader sees it: [using-the-board.md](../using-the-board.md).
