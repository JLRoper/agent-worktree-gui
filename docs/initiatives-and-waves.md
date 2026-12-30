# Initiatives and waves

An initiative is the board's name for one piece of work that can span projects and assistants. It carries two lists, and they answer different questions: which worktrees are about this work, and which tasks are planned for it, in what order. GET /api/initiatives answers both lists in one document.

## The two lists

```
initiative "Module separation: one subject per file in lib/"
|
|-- ATTACHED TREES  (subject membership)
|   |-- <repo>/.worktrees/lib-split-a
|   `-- <repo>/.worktrees/lib-split-b
|       -> one initiative chip on the row of each attached worktree
|
`-- WAVES  (plans, in position order)
    |-- wave 1  members: 574@<repo>/.worktrees/lib-split-a
    |                    588@<repo>/.worktrees/lib-split-b
    `-- wave 2  members: none yet
        (the record holds no list; each task's own waveId is the membership)
```

| list | a member is | membership lives in | changes with | drives |
|---|---|---|---|---|
| attached trees | a worktree | the initiative's own tree list | POST /api/initiatives/move, action add or remove | the initiative chip on that worktree's row |
| waves | a task in any assistant's queue | the task's own waveId | POST /api/assistant/queue, action edit, field wave | the wave lane (members, derived state, gates) and the initiative chip on that task's row |

Attached trees are subject membership. A tree is in the list because its subject is the initiative's subject; the chip drawn on the worktree row follows that list, and a tree may carry two chips when two pieces of work share it. The list says what the tree is about, not what it is doing: a tree attached to an initiative can be idle, landed or abandoned, and none of that changes the attachment.

Waves are plans. A wave is an ordered, gated group of TASKS inside one initiative. It never owns a tree, never stores a member list, and never stores its state: the members are exactly the tasks whose own waveId names that wave, from any project, and the state is folded from those members plus one live read of the wave's gates on every read (lib/waves.js). A task with no waveId is in no wave at all; it is never defaulted into the first one. No wave record lists its members, so there is nothing to keep in sync when a card moves.

The two lists meet only in the read. The initiative's assistants strip counts a task in two cases: the task's worktree is one of the attached trees, or the task names one of this initiative's waves and its owner is an assistant the initiative has recorded (routes/initiatives-read.js). A filing records that owner on the initiative itself, so a task with no worktree of its own still lists under the assistant who owns it. The wave lane counts a task when the task names the wave, whatever its worktree. That is why a wave can show a task from a tree the initiative does not list, and why attaching a tree puts no task in any wave: the writes are independent, and neither route checks the other list.

## The initiative a task row shows

A task card carries an initiative chip for two reasons, and they are read as one list: an initiative holds one of the task's trees, or the task names a wave that belongs to an initiative. The second is a derivation, not a second field the reader sets. A wave record already carries `initiativeId` (lib/waves.js), so a task that names the wave names its initiative one hop away (lib/wave-initiative.js). Rows 977 and 978-983 are the case that exposed it: wave members with no worktree of their own, drawing "no initiative" while their wave's card listed them.

The derivation happens at both ends. A write that sets the wave membership (queue add with `waveId`, or edit with `wave`) resolves the wave's initiative and stores it on the task as `initiativeId`, in the same write, so a later read without the wave store still has the chip. An edit that does not name `wave` leaves the field alone. Clearing the wave clears the derived initiative in the same write, and the card falls back to its trees (or to the muted chip). A read derives it again for any row that carries only `waveId`, which is why a panel restarted onto this code draws the chip for rows written before the field existed, with no backfill write to any queue file.

A wave the store does not hold, or an initiative id the map does not hold, adds no chip: the muted chip says so in its title rather than naming a piece of work nobody can open. The chip and any initiative view read the same resolved list, so the row and the initiative's own card cannot disagree about which piece of work a task belongs to.

## Rows that carry no wave, and the offer

A task with no `waveId` is in no wave and nothing defaults it into one. That is legal, and it used to be silent: a row filed without a wave looked exactly like one that belongs in a wave nobody needed to name. Three reads now say otherwise, and none of them is a rule:

- **Suggest at file time.** `POST /api/assistant/queue` with `action: "add"` answers the filed row plus `suggest`, the candidate waves and initiatives for its project (lib/wave-suggest.js). A row filed WITH a wave is offered nothing. The ranking weighs, in this order: the row's project against the projects the wave already touches (the trees its initiative holds and the projects of its member rows), the row's claimed files against the wave's own paths (its members' files and the artefacts its `file-exists` gates name), the words its title shares with the wave's and its initiative's titles, and recency as a tie-break. A wave whose project is known and different is not a candidate at all; only open waves are (a wave every member of which is done, or one an exit gate abandoned, is closed work). Nothing is applied: the row keeps exactly the `waveId` the caller sent, and the only write that moves membership is the queue's edit door. A row that matches nothing answers `said`, one plain sentence naming what was looked at, and files unchanged.
- **Show the gap on the card.** Every open card whose row carries no wave draws a muted "no wave" chip (`queueNoWaveChip`, public/board/queue-detail.js), beside the initiative chip. It is a link, not a scold: on the full card it is a button that reads `GET /api/assistant/queue/suggest?assistantId=<id>&task=<id>` and opens the same ranked offer under the pane header, one press per candidate, and the press is the edit that attaches it. The compact card the Initiatives tab draws carries the same chip as a span, because that mode is read-only by construction. A done row draws no chip: a closed row's membership is history.
- **Count it in every digest.** The queue digest every assistant reads (lib/assistant/queue-read.js `queueDigest`) carries one line at its foot: how many open rows carry no wave, their ids and titles (six, then a count for the rest), and the one-press attach as a literal payload, `POST /api/assistant/queue {"action":"edit","id":<id>,"wave":"<wave id>","by":"<your id>"}`. The line is absent when there is nothing to count. Done rows are not counted.

None of this blocks a filing, refuses a spawn or invents a wave: the add answer is `ok: true` before the offer is computed, the offer is best effort (a store that throws logs and leaves the answer without one), and an empty offer is a sentence rather than an empty list to puzzle over. The queue row 1243 is the reader's decision: encourage heavily, force nothing.

## What a wave's state is

A wave's state is derived on every read from its members and its entry and exit gates; the record has no state, done, doneAt, percent or blockedBy field to go stale. A gate answers met, unmet or cannot tell, and cannot tell blocks: a gate never passes because a member said so. The auto switch, when a wave carries it, opens the next wave in position order on a read from live evidence; nothing is written between reads, and an auto-opened wave inherits no switch. That is why a wave can be read correctly after rows moved: there is no snapshot to believe.

## The wave fold, and what a minimised wave is

A wave row folds to TWO BLOCKS: its head line (`.wave-head`, the numbered circle, the chevron, the title and the four presses) and its information line (`.wave-info`, the state, the count, the gates, the switch and the template note). Everything under them is the wave's BODY, and the press hides it whole: the member rows of a single-lane wave, and for two or more lanes the lane cards, the three-or-more summary strip and the join note, all inside one `.wave-body` wrapper. A folded wave is therefore the same two blocks and the same height whatever its lane count, and the lane set is one press away rather than half of it staying on the line. That is the rule row 947 settled: row 921's fold hid the member boxes and left the lane heads, or the summary strip, drawn above them, so the two-line promise held only for a wave running in one lane.

The default is computed on every load and never remembered (public/core/wave-fold.js): a wave whose every member is done starts folded, the highest position and the store's current wave start open, and an abandoned member does not count as done. The only memory is a press made while the tab is open, held for that page in public/core/waves-lane.js. One sentence is drawn OUTSIDE the body on purpose: the refused lane alert, because a wave that cannot close must say so while it is folded.

## The per-assistant id hazard

Every assistant numbers its own queue from one. There is no global row number. The row that prompted this page is the demonstration: in assistant-3's queue, #446 is "Dissolve late.css"; in assistant-1's queue, #446 is "Reconcile the uncommitted edits sitting in the primary checkout". The same number names two unrelated pieces of work, owned by two different assistants.

So never join on a bare id. Carry the owner plus the tree path everywhere a task is named. GET /api/jobs names each card's assistantId and assistantName; GET /api/initiatives stamps assistantId, assistantName and assistantLabel onto every wave member before the fold, because the queue file is per assistant and the owner is only known where the queues are flattened (lib/wave-views.js taskWithOwner). A wave member without an owner still draws, but it cannot open a queue it cannot name.

## The member key

A wave member's key is `<task id>@<tree>`, from waveMemberKey in lib/wave-views.js. The key is the task id, an at sign, and the worktree path: backslashes become forward slashes, a trailing slash is dropped, and the whole key is lowercased. Written out, a key therefore looks like 574@c:<tree>, where the part after the colon is that worktree path. Both the lane and the wave evidence map compute it with the same function (collectWaveEvidence uses waveMemberKey, never its own copy), so a key copied from a member list finds the same member in an evidence read. A bare 574 is not a key: it is a number every assistant's queue reuses.

## Filing a card, and carding a done row after the fact

Filing a card is one edit on the task row: POST /api/assistant/queue {action:"edit", id, wave}. Membership is the task's own waveId, so that edit is the one door a card joins a wave through. An absent wave field leaves the row where it is; null or an empty string takes it out; there is no separate move and no default wave. An id the wave store does not hold is written verbatim, and the card stays in no wave's member list until the record exists; the row still names it. The same write resolves the wave's initiative onto the row (`initiativeId`), so the card shows its initiative chip without the reader naming the initiative a second time, and an edit that clears the wave clears that derived field with it. The same edit files the card on that wave's initiative: the row's worktree joins the card's Projects section, and the row's owner assistant joins its Assistants section even when the row has no worktree. Re-filing the same pair writes nothing a second time.

Worked example, carding a done row after the fact. Assume row 712 in your own queue is done and carries no waveId: the work landed before anyone planned it, and re-running it would be wrong. Membership is a field, not a state, so the row can still join a wave now.

1. Read the wave id: GET /api/initiatives, the initiative's waves lane. Wave ids are opaque; copy one rather than building it from the title.
2. File the card into that wave: POST /api/assistant/queue {assistantId:"<yours>", action:"edit", id:712, wave:"<wave id>"}. The row now carries the waveId. Its state is untouched and stays done, so the wave lists finished work instead of re-running it. Name your own assistantId: the route defaults to the primary assistant when the field is absent, and a row belongs to its creator.
3. Read it back: GET /api/initiatives. The wave's member list now carries 712@<tree> with the owner stamped beside it, and the wave's state folds the finished row in.
4. To take it back out: the same edit with wave:null or wave:"". The card leaves the wave and the wave's fold loses it on the next read.

If the done row is in another assistant's queue, it is not yours to card: a row belongs to its creator. Ask that assistant or the reader; never post the edit into another queue.

## Attaching and removing a tree

POST /api/initiatives/move {tree, initiative, action:"add"} attaches a worktree; action:"remove" detaches it. Attachments accrete: a closed wave never prunes its trees, so a tree that landed stays attached until someone removes it. Removing a landed tree is cleanup, not a decision about the work: it takes the chip off the row and the tree out of the assistants strip, and it touches no task or wave. The initiative's own history records the change of attachment, so the removal is judged against who made it.

## Choosing the initiative and the wave

Two module-separation initiatives exist: "Module separation: public/ into per-concern modules, the old entry point re-exporting" and "Module separation: one subject per file in lib/, with the old path re-exporting". Pick by the file being split, never by name similarity: a split of a file under public/ is the public/ initiative even when the new modules read like lib/ concerns, and the reverse holds too. Read both titles with GET /api/initiatives before attaching.

The creator of a card decides its wave. When no better answer exists, use the initiative's latest wave; when a task made the new card necessary, prefer that task's wave, because that is the plan the card belongs to. Do not invent a wave id: an unknown one leaves the card in no wave's member list until the record exists.

## Child worktrees and rollups

Cutting a child worktree from a row, and rolling it back into its parent, is a different feature with its own rules: [child-worktrees-and-rollups.md](child-worktrees-and-rollups.md). This page does not repeat it.

## The links on an initiative

A link is a reference the whole board keeps, not a flag on one initiative. One registry, `links.json`, beside
`initiatives.json`, holds ONE ROW PER NORMALISED URL: the name, the description, the kind (ticket, documentation,
pull request or unknown) and the initiatives the link belongs to, each membership carrying that initiative's own order.

| surface | what it draws | where it writes |
|---|---|---|
| the Links tab, after Bridge | every active row, drawn in the order the tab's own two-state control asks for (edited, newest change first, or created, newest filed first; the choice is `config.json`'s `linksSort`), with its chips, a search over name/description/url and a soft Put away | `/api/links` |
| an initiative's own Links section | that initiative's subset, in the reader's order | the same `/api/links` store, through `lib/initiatives.js` |

The same ticket filed under two initiatives is ONE row with two chips. Filing it again under a third adds a chip
without touching the other two; the newest name and description win, and the chip's tooltip names the initiative it is
for. A row with no chip is a real state (a board-wide reference not filed yet), and a chip press in the tab filters the
tab on the first press and opens that initiative's pane on a second press. Put away is soft: memberships and order stay,
Restore returns the row exactly where it was, and nothing deletes a link because an initiative was archived. Deleting an
initiative never deletes links: `archive` leaves every membership on the registry, so Restore brings the card and its
chips back together.

The guardrails are the ones the per-initiative section always had, and they live in `lib/links.js`: the url must be
http(s), the kind is required and one of the four, and the caps are `LINK_TITLE_MAX` 120, `LINK_DESCRIPTION_MAX` 500,
`LINK_URL_MAX` 2048 and `LINKS_MAX` 100 per initiative. `unknown` is a prompt to fix the url, not a resting place: a link
filed there is asking the reader to say what it is.

`links.json` is created by the one-time migration on the first boot after this landed: every initiative's stored links
are folded in keyed by normalised url, first occurrence creating the record, a later one adding its initiative and taking
the newer wording, and each membership keeping the position it held. The boot logs a dry run first (the counts and every
row it would change), then applies; `migratedFrom` makes the second boot a no-op. `POST /api/links/migrate` runs the
same plan on demand, a dry run unless `{apply: true}`, and the legacy arrays on `initiatives.json` are left in place as
the backup rather than cleared.

## The order the tab draws in

The list keeps the reader's positional order - the 1..n `order` the arrows write - and the ACTIVE view also has an
entry order: when the tab is entered it sorts every unpinned card by `lastChangedAt`, newest first, and it holds that
sequence for as long as the tab stays on screen. A poll, an edit, a pin and a settling task therefore never move a card
under the reader's hand; re-entering (opening the tab, Refresh, the Active/Archived switch back, or the order switch)
sorts again from the store.

`lastChangedAt` is STORED, never derived. The writers stamp it in the same save that makes the change: `create`, an
edit of the title, the description or the tags (`update`), a link added, amended or removed (`addLink`/`editLink`/
`deleteLink`, including the registry-backed path through `stampChanged`), and a tree attached or detached (`move`). A
NOTE does not stamp it (the log is the card's memory, not its content), a REORDER does not (it writes `order` and
`orderAt`), and a task's STATE change never reaches `initiatives.json` at all - which is the rule the whole recency view
is built on: every settling worker would otherwise reshuffle the list all day. A record written before the field
existed reads `updatedAt`, then `createdAt`, so an older store keeps an honest order.

A pin is a FLAG with its own place, not a move to the top: `pinned` plus `pinOrder` (one past the highest in use, so the
block keeps the order the pins were made in), and `POST /api/initiatives/pin {id, pinned}` writes those two fields only.
`order` and `lastChangedAt` are untouched, the pinned card's arrows are disabled (it never reorders), and unpinning
clears both fields - the card returns to the place it held in the positional order and to its own place in the recency
sequence, because the entry sequence still names it.

The header says which order is in force and switches between the two. The mode is the PANEL's setting, not this store's:
`config.json`'s `initiativeOrder` (`recency` or `position`, default `recency`), written by
`POST /api/settings/initiative-order {mode}`, carried on the read as `orderMode`, and part of the read memo's key so a
save is visible on the next read. A positional move - plain or Ctrl - forces `position` first, because a positional edit
made in the recency view is undone by the next entry sort; the card's note says the switch happened.

The composition is `public/core/initiative-sort.js` (pins first, then the order in force) and it is handed the list the
search and the tag filter have ALREADY narrowed: a filtered set keeps its pinned cards first and pages its own result
from page one (`public/core/initiative-pages.js`).

## Who reads AGENTS.md

This repository's AGENTS.md is not loaded automatically. A worker reads it only when its brief names it: the per-run cwd patch that would put AGENTS.md in the worker's working directory is unapplied, and native injection is unproven. Do not assume a worker has read these rules, and put the one rule the brief depends on into the brief itself.
