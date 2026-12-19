# The per-repo bug list: any agent files one, a press re-checks it, a press files a row

One page for the store the reader asked for on 2026-12-19 (rows 1248 and 1249). A finding that is not work lives here
instead of in the queue, and it becomes a queue row only when the reader promotes it. This page states the store, the six
routes, the two page surfaces and the one-line call a worker brief quotes.

## What it is, and what it is not

An inbox of observations. A bug holds a title, what was seen, how to reproduce it and where it was seen; it has a
severity, a status and an ANCHOR - the file, the quoted snippet and the commit it was found on. It is filed against ONE
project. It is not a queue row: nothing promotes itself, no route files a row, and no bug can be closed by landing
anything.

The queue stays the only list of work. A promotion is two deliberate writes made by the page, in this order: the
project's own add form posts to `POST /api/assistant/queue` (the queue's route mints the row and its id), then the
entry is updated with `status promoted` and that row id. The one-press research action uses the same two-write shape,
with `kind: research` and `researchRowId`. The bug store never writes a queue file and the queue route never writes a
bug file.

## The store

One file per project, under the panel's state directory:

    <stateDir>/bugs/<project>.json

`<stateDir>` is the same folder the queue and the jobs store live in (`logs/state` on a default install, `logs/` in a
sandbox). Never inside the repository a bug describes, and never a second copy in a worktree: the panel owns this file
and a commit cannot reach it.

    {"version": 1, "project": "<name>", "seq": 3, "bugs": [ ... ], "updatedAt": "<iso>"}

`seq` hands out the ids, so a create never needs one from the caller and two agents filing at once cannot collide. A
project that has never had a bug has no file until the first create; the create makes it.

One entry:

| field | what it holds |
| --- | --- |
| `id` | a number, unique inside the project's file |
| `project` | the project's own name |
| `title` | one line: the symptom and the file it happens in |
| `body` | the observation, in the finder's words |
| `repro` | how to reproduce it, verbatim, with its own line breaks |
| `severity` | `blocker`, `bug`, `clunky`, `idea` |
| `status` | `open`, `fixed`, `wontfix`, `promoted`, `gone`; only `open` is counted on the header |
| `author` | who filed it. Only this writer may rewrite the entry's own text |
| `anchor` | `{file, snippet, commit}`: the file it was seen in, the lines quoted from it, and the commit it was found on |
| `check` | `{at, by, state, file, line, head, output}`: the last re-check's answer and the text it printed |
| `notes` | `[{at, by, text}]`: appended riders, newest 40 kept, never rewritten |
| `research` | `{rowId, rowAssistant, at, by}`: the RESEARCH row one press filed, and never more than one |
| `found_by` | `{assistant, row, thread, jobId}`, whichever the finder knew |
| `found_at` | `{at, commit, build}` |
| `links` | `[{label, url}]` for an http(s) page, `[{label, path}]` for a file in the finder's tree |
| `rowId`, `rowAssistant`, `promotedAt` | what a promotion became, and when |
| `createdAt`, `updatedAt` | the age the order counts from, and the last write |

A file over its cap drops its oldest `fixed`, `wontfix` and `gone` records first. An `open` or `promoted` record is never
dropped by the cap: it is a fact somebody still needs. A file that exists and cannot be parsed is reported and refused,
never rewritten from empty.

### Anchors, not ages

The anchor is what makes staleness visible: there is no N-day timer, no stale badge and NO age drawn anywhere on an
entry. An entry filed before anchors existed has `anchor: null`, says so on its own body, and offers no re-check.

One press (`POST /api/bugs/recheck`) re-reads the project's working tree - the panel's primary checkout of that project -
and answers exactly one of three things (lib/bug-anchor.js):

| answer | what was read |
| --- | --- |
| `present` | the anchored file exists and the quoted snippet is in it, at the line the answer names |
| `moved` | the snippet is not in the anchored file any more, but `git grep` finds it in the working tree, and the answer names the file and line it is in now |
| `gone` | the snippet is nowhere in the working tree (`git grep` exit 1) |

The match compares TRIMMED lines, so a reindent is not the code going away; the search reads tracked files of the working
tree, skips binaries and whatever `.gitignore` hides, and is bounded (15 seconds, 8 MB of answer). The check's own
output is stored on the entry as `check.output` and drawn in the entry - that text, not the state word, is the evidence.

`gone` is the one status a caller may not set by hand: the route refuses it with a sentence pointing at the re-check. A
re-check that answers `gone` on an `open` entry moves it to `gone`; a check that answers `present` or `moved` on a `gone`
entry moves it back to `open`. A settled entry (`fixed`, `wontfix`, `promoted`) keeps its state: that is a person's
decision, and the check is evidence beside it. NOTHING IS EVER DELETED by a check - a gone entry stays in the list,
greyed (opacity, on top of its own evidence), with its notes and controls live.

## The six routes

    GET  /api/bugs                      every project that has a list, with its counts
    GET  /api/bugs?project=<name>       one project's entries
    GET  /api/bugs?all=1                every project's entries in one list, each naming its project, plus totals
    POST /api/bugs                      create
    POST /api/bugs/update               change one entry, append a note, record a row
    POST /api/bugs/recheck              re-read one entry's anchor against the project's working tree

The three reads are open, like the rest of the board's reads. The three writes ask `x-panel-token` exactly as every
other write route does, so a browser on another machine without the token is refused 403.

### The create, in one line

    curl -s -X POST http://127.0.0.1:7331/api/bugs -H 'content-type: application/json' -d '{"project":"agent-worktree-gui","title":"the bugs chip hides when the project is folded","body":"the count sits on the meta line, which a folded project hides","repro":"1. fold the project\n2. look for the count","severity":"clunky","anchor":{"file":"public/board/bugs.js","snippet":"function bugChipHtml(name) {","commit":"56620aa"},"found_by":{"assistant":"assistant-2","row":"1249"},"links":[{"label":"report","path":"docs/reports/x.html"}]}'

A worker brief names it as: `POST /api/bugs {project, title, body, repro, severity, anchor, found_by, links}`. The
answer is `201` with `{ok, bug, counts, file, projectKnown, note}`; `bug.id` is the number a later write uses.
`projectKnown` is false for a repo the board does not scan - the write is NOT refused for that, because a repo nobody
scans can still hold an observation. A re-check on such a project IS refused: there is no working tree to read.

The body, the repro, the links, the anchor, the found-by and the found-at are all optional. The title is not, and a
severity that is not one of the four is a 400 that names them.

### The update, and who may write what

    curl -s -X POST http://127.0.0.1:7331/api/bugs/update -H 'content-type: application/json' -d '{"project":"agent-worktree-gui","id":3,"status":"fixed"}'

A promotion sends both fields, because the row reference is what "promoted" means:

    {"project":"agent-worktree-gui","id":3,"status":"promoted","rowId":1249,"rowAssistant":"assistant-2"}

A research row is recorded with its own field, and does not change the status (a check is not a fix):

    {"project":"agent-worktree-gui","id":3,"researchRowId":1251,"researchRowAssistant":"assistant-2"}

A note is appended, never written over, by anybody:

    {"project":"agent-worktree-gui","id":3,"note":"I disagree: the dialog does close on Escape","by":"assistant-3"}

`status promoted` without a `rowId` is a 400, and a `rowId` on any other status is a 400 too. Moving an entry back off
promoted drops the reference. An update that changes nothing answers `changed: false` and writes nothing.

AUTHORSHIP SPLITS EDIT FROM STATUS. The entry's own text - `title`, `body`, `repro`, `severity`, `links`, `anchor`,
`found_by`, `found_at` - is its author's: the finder named on the create, else the caller's `by`, else `reader`. A caller
who is not the author and touches one of those fields is refused `403` with a sentence naming the author and the two
doors that are open (a note, or a status). Anybody may append a note and set a status. So a disagreement becomes two
notes and a status, never a silent overwrite.

The answer is `{ok, bug, changed, counts, file, note}` - the whole entry and the project's counts, so a caller does not
have to read again to know where the list stands.

### The re-check

    curl -s -X POST http://127.0.0.1:7331/api/bugs/recheck -H 'content-type: application/json' -d '{"project":"agent-worktree-gui","id":3}'

The answer is `{ok, project, id, state, output, check, bug, changed, statusMoved, counts, note}`. `state` is one of
`present`, `moved`, `gone`; `output` is the check's own text; `bug.check` is that text as stored. A refusal - no anchor,
a project this panel does not scan, a git that could not run - is a `409` or `503` with the sentence and, where it got
that far, the partial output; the entry's old check is left exactly as it was, because a failed check must not look like
a fresh one.

## The pages

### The project's own bar

- A `bugs: N` chip on each project's second head line, counting `open` only. `?` before the first counts read lands, so
  the header never claims a clean project it has not read.
- The Bugs bar under it: the count line, Refresh, `all bugs` (the global page), close, the one-line create call, then the
  entries.
- Entries are ordered severity first, then age (oldest first), then id - the store's order, applied again by the page.
- An entry expands in place to its anchor (file, commit, the quoted snippet), its body, its repro in a monospace box, the
  links, who found it, the last check's answer and its output, the notes, a status control, Recheck, Research it,
  Promote to a row, and the note box.
- The summary carries severity, title, status, `checked: present|moved|gone` (or `not checked`), the promoted row and the
  research row. It carries NO age.
- A promoted entry shows `promoted: row N` and offers no second promotion. An entry with a research row shows
  `research: row N` and offers no second one.
- The promote form is the queue's own add fields (assistant, title, detail, files) pre-filled from the entry. Nothing is
  filed until File the row is pressed; a failed queue write leaves the entry open and says why, and a row that was filed
  before the second write failed is named on the entry's own error line rather than silently lost.
- The form is drawn by the surface the press was made on: a press on a project's bar opens it in that bar, and a press on
  the global page opens it on the page's own row, with the caret in its title box (queue row 1319). Only one surface
  draws it, so the bar can never hold a copy behind the page's overlay.
- The bar is a column at every width. At 390 the entry's title takes its own line, the status control, Recheck, Research
  and Promote each take a line, and the repro scrolls inside its box rather than widening the card.

### The global page

One page for every project's entries, opened by the `Bugs` button in the panel's header (whose badge is the fleet-wide
open count) or by the `all bugs` control in any project's bar:

- one read, `GET /api/bugs?all=1`, in the store's order across the whole fleet;
- one row per entry, each naming the project it belongs to, drawn by the same renderer as the project's bar;
- four filters - project, severity, status, and a text filter over the title, body, repro, anchor and notes - that
  narrow the list in place; the three the reader named are the three selects;
- every press an entry offers works here: status, Recheck, Research it, a note, and Promote to a row. Promote draws the
  promote form ON this page, inside the row the press came from, with the caret in its title box - the form is never
  opened in the project's bar, which this page's overlay would hide (queue row 1319);
- the line says how many entries the filters leave and how many are open in the store, and an empty answer says so
  rather than drawing nothing;
- Escape closes it and hands the caret back to the header button; at 390 it is the whole screen and each filter takes its
  own line.

## Non-goals, kept

- No auto-promotion. Nothing in `lib/bugs.js` or `routes/bugs.js` can create a queue row.
- No second queue. The promotion and the research press post to the queue's existing add route.
- No age badge, no stale timer, no age-based deletion.
- Nothing is written into the described repository. The re-check only READS it (the anchored file, and `git grep`).
- Nothing is deleted from the store by a check, a note or a status.
- The queue store is not touched by `lib/bugs.js`. A route test compares every assistant queue file byte for byte around
  the whole bug run.
