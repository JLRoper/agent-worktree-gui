# The turnover workflow

The turnover workflow is how several workers change one feature at once without stepping on each other's
trees, and how the collected work reaches the landing branch as one reviewed change. The cut and roll
mechanics are in [A child worktree, and rolling it back into its parent](child-worktrees-and-rollups.md);
this page is the flow those mechanics serve.

The kinds and the parent rule the flow rests on are on one page: [Tree kinds, parents and the cut](tree-kinds.md).

## The flow

1. **One worker, one worktree.** Each concurrent worker owns its own worktree for its own paths. Two workers
   may run at the same time, but they do not share a checkout, an index or a branch, so a commit in one tree
   can never move a file under another worker's feet.
2. **A child commits on its own branch only.** The child writes its own tree and its own branch. It never
   writes the parent: not a file, not the parent's index, not the parent's HEAD. Its work becomes visible
   to the feature only through a merge the parent performs.
3. **The parent turnover worktree merges, gates and pushes.** The parent turnover worktree is the only tree
   of kind T in the flow. It receives each child's branch with a fast-forward or a merge commit, runs the
   project's gate there - the fast command, the verify list and the full-suite policy recorded on the
   project - and pushes the turnover branch. The gate runs on the integrated result, not on each child in
   isolation, so a child that passes alone but breaks a sibling is caught before the branch leaves the box.
4. **The pull request waits for every child.** Only when every child is merged and pushed does a pull
   request open against the landing branch. The request is the whole feature, not one child: its diff is the
   accumulated turnover branch, its gate result is the one measured in the parent, and no worker opens a
   request for its own slice.
5. **The landing chip decides how it lands.** The project's landing chip then decides self-merge or
   reviewer. `self-merge` opens the pull request, lands it with `npm run land:pr`, reads back `MERGED` and
   proves the work is on the landing branch. `pr-only` opens the pull request and stops, parking the row on
   the reviewer with the request and its head sha. The mode belongs to the project
   (`lib/landing-policy.js`), not to the worker, so every feature of that project lands the same way.

## Who writes what

| The tree | It writes | It does not write |
|---|---|---|
| a child worktree (research or implementation) | its own files and its own branch | the parent, the parent's index or HEAD, the landing branch, a pull request |
| the parent turnover worktree (kind T) | its own merged branch, the gate result, the pushed turnover branch, the pull request | a child's tree or branch |
| the landing branch | the merged pull request, in the mode the landing chip records | anything a worker pushes directly |

## Why the flow is shaped this way

- **Concurrent workers need disjoint trees.** A worktree is cheap and a shared checkout is not: two workers
  in one tree would serialise on the index and could commit each other's half-finished edits.
- **The parent is the one writer, so the merge is one decision.** A child that merged itself into the
  parent would race every sibling; a child that only commits on its own branch leaves the parent to merge
  in the order it chooses, under one writer lock per parent branch.
- **The gate belongs where the union is.** A gate that ran only in each child would never see two
  individually clean changes that conflict semantically. The parent runs it after every merge, on the
  branch a reviewer will read.
- **One pull request per feature.** A request per child would ask a reviewer to reconstruct the feature
  from fragments and to merge them in the right order. The turnover branch already is that order.
- **The landing mode is project policy.** Whether a request is landed by the worker or parked for a person
  is a property of the repository, not a choice a worker makes mid-turn.

## Where the panel states it

- **Settings > Turnover** is a read-only page that states the five steps and who writes what. It has no
  controls and calls no route; it is the panel's own copy of this page's rules.
- **Settings > Repo > Worktree kinds** explains the T, R and I records a cut writes, and **The project
  chips** explains the `turnover:` and `gate:` chips the flow reads.
- **The project card's landing chip** is the control that records the mode named in step 5.

The panel does not invent a push or a pull request for a child. A child that needs to push first meets the
panel's push permission controls, exactly as any other tree does; its own landing is the merge into the
parent, and the parent is where the feature's push and pull request happen.
