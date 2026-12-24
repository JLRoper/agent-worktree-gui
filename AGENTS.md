# AGENTS.md

A repo AGENTS.md reaches a worker only when its brief names it: the cwd patch that would load it
is unapplied and native injection is unproven. Put the rule the brief depends on into the brief.

## The rule that decides what may land

Only a turnover branch lands. A child of implementation or research kind is merged up into its
parent worktree and never opened as its own pull request, and a parent that is not itself
turnover is rolled up again until the work reaches a turnover branch. The row's LANDING block
governs the mode; a brief's prose is advisory.

## The rules in one place

[How this board is driven](docs/agents/driving-the-board.md) states the nouns and who may write
each, the three kinds, the lane rule that reads a row's `files` field, the budget and the
twenty-minute suite ceiling, where the truth lives, and how to ask the reader instead of
guessing. Read it before a landing, a cut, or a brief you have to interpret.

Initiatives, waves, the per-assistant id hazard and the member key:
[docs/initiatives-and-waves.md](docs/initiatives-and-waves.md). State backups and their short
stamp under `backups/`: [docs/state-backups.md](docs/state-backups.md).

## Calls

`GET /api/assistant/queue` rows: state, thread, tree and files. `GET /api/jobs` the run cards,
each with its assistantId. `GET /api/initiatives` attached trees and waves. `POST
/api/assistant/queue` a row: add, edit, wave. `POST /api/initiatives/move` a tree: add or remove.
`POST /api/deliverables` one file into the Deliverables tab: `{path, text}` plus `clarify` when a
card presented it. It is the only door an assistant turn has for a hand-over (the worker's DELIVER
line is read at settle only), it writes the same record, and a path outside the panel's data
directory or the named run's tree is refused by name. `POST /api/bugs` a finding that is not work:
`{project, title, body, repro, severity, anchor, found_by}` - one file per project under the state
directory, and promoting it to a queue row stays the reader's press. An entry carries an anchor (the
file, the quoted snippet and the commit), and `POST /api/bugs/recheck` re-reads it against that
project's working tree to answer present, moved or gone ([docs/bugs.md](docs/bugs.md)).

Never write into another assistant's queue, and never join on a bare row id: it names a row in
one queue only, so carry the owner and the tree path.

## The gate

`npm run test:changed` plus the row's `verify:<surface>`; `npm run test:batch<N>` when the row
names a batch. `npm test` refuses by design and the full suite is `npm run test:full`, run when
the row asks for it or a turnover branch is landing. A suite run past twenty minutes is cancelled
and answers nothing, so say what you ran and what it answered.

`test:changed` also runs the three tree-wide landing checks BEFORE it selects a test file, because
none of their subjects belongs to one test: `tools/absolute-paths.mjs` refuses a drive-letter path
that is not in `tools/absolute-paths.allow` (the same tool `.githooks/pre-push` runs on the commit);
the css split, read as both its halves, has its pin refuse sheets that no longer match
`tools/css-split-pin.txt` and its origin half refuse a rule edit with no `ACCEPTED_EDITS` receipt in
`tools/verify-css-split.mjs`; and the anchor gate reads `tools/verify-version-tags.mjs` at HEAD and
again at the base (`origin/main` unless `--base` names another), refusing a finding this change adds,
a pin over a finding the base never carried, a repair instruction relabelled as allowed, a pin that
names nothing, and any net increase in the check's failures. Three checks, four readings: the split
is counted once because its pin reads the origin half's own measurement of the sheets, and the one
claim a landing does not make is the split's HALF B, the rule stream the browser applied, which
still runs only under `npm run verify:css-split`. Every refusal names the file, the line and the
record to add, and the fix belongs in the commit that makes the change, not the next one. `npm run
verify:landing-gates` runs the same readings on demand.
