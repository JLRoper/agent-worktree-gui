# Tree kinds, parents and the cut

The one page that states the model the panel cuts by, the refusals that hold it, and the tests that pin it. It
replaces the older "three kinds" prose where that prose disagreed: a kind is now **stated on the line**, never
derived from a brief.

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
- **Children are optional, and addable at any time.** Any tree may gain children; a child's kind is whatever its own
  line states. The one-per-feature ask still governs a new container under the project's `ask` / `one-per-feature`
  policy.
- **Research never lands unless lifted.** Local only: it commits, is copied out and released.
- **Implementation merges into its parent's branch.** Local only: it is cut from the branch it merges into, and never
  pushes without a per-tree grant.
- **Turnover lands by pull request** as the container, under the project's landing policy.
- **No rung.** A tree carries no pipeline; a task carries its stage sequence on its queue row.

## The SPAWN line

```
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [<task id>] <project> | <brief>
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] FROM <parent ref> [<task id>] <project> | <brief>
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] IN [<task id>] <tree> | <brief in that tree>
```

`KIND` is read wherever it sits among the markers, and it is required on every SPAWN that cuts. A `SPAWN IN` starts in
a tree that already stands: it may state the word, and a record with a different kind refuses it by name, because a
tree keeps the kind it was cut with. The reader's own **New agent** card states `research` for them: it has no kind
control, and a card's run is a tree of its own that never lands unbidden.

A container branch named on the cut (`turnoverBranch`) is the answer, not a question: the project's turnover policy has
nothing left to ask. A cut on a project with no recorded turnover policy is free, exactly as its branch policy is.

`SPAWN FROM` names a **branch**, never a commit. `FROM origin/main` is a named landing cut and records its parent as
`main` - that is what makes the kind, the chart and the worker's landing paragraph work. `FROM <sha>` is refused: a
sha has no branch name, so it has no parent record and no kind.

## The refusals, worded once

The sentences live in `lib/branch-kind.js` (`kindMissingRefusal`, `kindUnknownRefusal`,
`implementationAtRootRefusal`), so a card, a journal line and a doc quote one wording.

| code | when | the reader sees |
| --- | --- | --- |
| `kind-missing` | a cutting SPAWN with no KIND | "the SPAWN states no KIND ... every SPAWN carries `KIND research`, `KIND implementation` or `KIND turnover`" |
| `kind-unknown` | `KIND <word>` that is not one of the three | "`KIND <word>` is not a kind - the three words are research, implementation and turnover" |
| `kind-mismatch` | the row states one kind and the line another | the line governs: "#<id> is filed as a <row> tree, but the SPAWN says `KIND <line>` ..." - the row is refused by name |
| `implementation-at-root` | `KIND implementation` with a main parent | "an implementation tree cannot stand at the repository root (<parent>) ... Cut the feature container itself with `KIND turnover`, or name its turnover branch" |
| sha pin | `SPAWN FROM <sha>` | "`SPAWN FROM <sha>` names a commit, not a branch ... Name the BRANCH ... or the REMOTE that carries it" |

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

## Where the model is enforced

- `lib/branch-kind.js` - the three words, `rootBranchName` (`main` and `origin/main` are the root), `planCut`
  (validation only), the refusal sentences.
- `lib/assistant/actions.js` - the `KIND` token and the grammar line every assistant preamble carries.
- `lib/assistant.js` - the missing/unknown word and the row mismatch, refused before anything is cut.
- `lib/assistant/apply.js` - the refusal card a harvest raises instead of a failed run.
- `lib/jobs.js` - `namedStartRefOf` (sha refusal, `origin/main` recorded as `main`), `makeWorktree` (validated kind, the
  turnover container cut, the fresh-base step), `rememberParent` (the record).
- `lib/fresh-base.js` - the fetch, the comparison, the fast-forward and the card's two write routes.
- `lib/features/spawn.js` - a `SPAWN IN` checked against the standing tree's record.

`tools/backfill-branch-kinds.mjs` keeps its heuristics for trees cut before the kind was stated: it is the one place a
brief is still read for a kind, and it writes `statedKind: null` with a `by` that names the backfill.

## The tests that pin it

| file | what it pins |
| --- | --- |
| `test/branch-kind.test.js` | the three words, `rootBranchName`, `planCut`'s three refusals, and that a stated research/implementation under any parent is legal and un-re-pointed |
| `test/spawn-kind.test.js` | a SPAWN-cut tree records the line's stated kind and its parent; a line with no KIND is refused by name; a row/line mismatch is refused in the row's name |
| `test/spawn-from.test.js` | the `FROM <ref>` line and grammar, the parent record, the sha refusal, `origin/main` recorded as `main`, and the `KIND` token in the preamble |
| `test/fresh-base.test.js` | the pure decision and the git read: current, ahead, fast-forward, dirty and diverged, and the card's two write routes |
| `test/landing-cut.test.js` | a stated implementation at the root is refused; a stated turnover cuts the container itself |
| `test/backfill-branch-kinds.test.js` | the backfill's heuristics are unchanged and write a null kind with a reason |
