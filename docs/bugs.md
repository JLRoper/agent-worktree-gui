# The per-repo bug list: any agent files one, promoting it is a press

One page for the store the reader asked for on 2026-12-19 (row 1248). A finding that is not work lives here instead of
in the queue, and it becomes a queue row only when the reader promotes it. This page states the store, the four routes,
the page's surface and the one-line call a worker brief quotes.

## What it is, and what it is not

An inbox of observations. A bug holds a title, what was seen, how to reproduce it and where it was seen; it has a
severity and a status and it is filed against ONE project. It is not a queue row: nothing promotes itself, no route
files a row, and no bug can be closed by landing anything.

The queue stays the only list of work. A promotion is two deliberate writes made by the page, in this order: the
project's own add form posts to `POST /api/assistant/queue` (the queue's route mints the row and its id), then the
entry is updated with `status promoted` and that row id. The bug store never writes a queue file and the queue route
never writes a bug file.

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
| `status` | `open`, `fixed`, `wontfix`, `promoted`; only `open` is counted on the header |
| `found_by` | `{assistant, row, thread, jobId}`, whichever the finder knew |
| `found_at` | `{at, commit, build}` |
| `links` | `[{label, url}]` for an http(s) page, `[{label, path}]` for a file in the finder's tree |
| `rowId`, `rowAssistant`, `promotedAt` | what a promotion became, and when |
| `createdAt`, `updatedAt` | the age the order counts from, and the last write |

A file over its cap drops its oldest `fixed` and `wontfix` records first. An `open` or `promoted` record is never
dropped by the cap: it is a fact somebody still needs. A file that exists and cannot be parsed is reported and refused,
never rewritten from empty.

## The four routes

    GET  /api/bugs                      every project that has a list, with its counts
    GET  /api/bugs?project=<name>       one project's entries
    POST /api/bugs                      create
    POST /api/bugs/update               change one entry

Both reads are open, like the rest of the board's reads. Both writes ask `x-panel-token` exactly as every other write
route does, so a browser on another machine without the token is refused 403.

### The create, in one line

    curl -s -X POST http://127.0.0.1:7331/api/bugs -H 'content-type: application/json' -d '{"project":"agent-worktree-gui","title":"the bugs chip hides when the project is folded","body":"the count sits on the meta line, which a folded project hides","repro":"1. fold the project\n2. look for the count","severity":"clunky","found_by":{"assistant":"assistant-2","row":"1248"},"links":[{"label":"report","path":"docs/reports/x.html"}]}'

A worker brief names it as: `POST /api/bugs {project, title, body, repro, severity, found_by, links}`. The answer is
`201` with `{ok, bug, counts, file, projectKnown, note}`; `bug.id` is the number a later write uses. `projectKnown` is
false for a repo the board does not scan - the write is NOT refused for that, because a repo nobody scans can still
hold an observation.

The body, the repro, the links, the found-by and the found-at are all optional. The title is not, and a severity that is
not one of the four is a 400 that names them.

### The update

    curl -s -X POST http://127.0.0.1:7331/api/bugs/update -H 'content-type: application/json' -d '{"project":"agent-worktree-gui","id":3,"status":"fixed"}'

A promotion sends both fields, because the row reference is what "promoted" means:

    {"project":"agent-worktree-gui","id":3,"status":"promoted","rowId":1249,"rowAssistant":"assistant-2"}

`status promoted` without a `rowId` is a 400, and a `rowId` on any other status is a 400 too. Moving an entry back off
promoted drops the reference. An update that changes nothing answers `changed: false` and writes nothing.

The answer is `{ok, bug, changed, counts, file, note}` - the whole entry and the project's counts, so a caller does not
have to read again to know where the list stands.

## The page

- A `bugs: N` chip on each project's second head line, counting `open` only. `?` before the first counts read lands,
  so the header never claims a clean project it has not read.
- The Bugs bar under it: the count line, Refresh, close, the one-line create call, then the entries.
- Entries are ordered severity first, then age (oldest first), then id - the store's order, applied again by the page.
- An entry expands in place to its body, its repro in a monospace box, the links, who found it and on which commit and
  build, a status control, and one promote action.
- A promoted entry shows `promoted: row N` and offers no second promotion.
- The promote form is the queue's own add fields (assistant, title, detail, files) pre-filled from the entry. Nothing is
  filed until File the row is pressed; a failed queue write leaves the entry open and says why, and a row that was filed
  before the second write failed is named on the entry's own error line rather than silently lost.
- The bar is a column at every width. At 390 the entry's title takes its own line, the status control and the promote
  action each take a line, and the repro scrolls inside its box rather than widening the card.

## Non-goals, kept

- No auto-promotion. Nothing in `lib/bugs.js` or `routes/bugs.js` can create a queue row.
- No second queue. The promotion posts to the queue's existing add route.
- Nothing is written into the described repository.
- The queue store is not touched. A route test compares every assistant queue file byte for byte around the whole bug
  run.
