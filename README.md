# agent-worktree-gui

A local panel that watches every git worktree across one or more projects, and runs Hermes agents in
their own worktrees — live output, mid-turn steering and approvals on the agent's card.

Zero dependencies. No `npm install` needed: plain Node (`node >= 22.5`) + stdlib, plus HTML/CSS/JS
served straight from `public/`.

    start.cmd              # foreground (Ctrl+C to stop)
    start-background.cmd   # detached, logs to logs\server.out.log / .err.log
    stop-background.cmd    # stop it

The background launcher and panel restart capture stdout and stderr in the panel's configured log directory.
Both active files and their archives share a 20 MiB cap; the oldest bytes are discarded first. Logs roll at each
UTC hour boundary, on startup, and when the combined active files reach 2 MiB. Very large writes are split across
segments; oversized legacy logs retain their newest bytes. `server.pid` still names the panel, not its log supervisor.
The supervisor stops the panel if it cannot safely write its logs; a forced supervisor termination may also break its pipes.
The log directory must be trusted; log and pid paths reject symlinks and hard links, but this is not a sandbox
against an attacker concurrently replacing directory components.
Foreground `node server.js`, `npm start`, and `start.cmd` continue to use the console rather than these log files.

Then open **http://127.0.0.1:7331**. The page itself — every control, chip and gesture — is documented in
[docs/using-the-board.md](docs/using-the-board.md).

The operational how-to for each project the panel carries — where its work lands, how it is built, tested and run —
is a project runbook under [docs/runbooks/](docs/runbooks/README.md); `email-multi` is the first.

## Running it on another machine

**Point an agent at it.** `SETUP.md` is written to be *executed* rather than read: exact commands, a
verification section, and what each failure mode means. The repo is private, so hand an agent on the
other machine this:

> Clone `JLRoper/agent-worktree-gui` with `gh` (it is private), follow `SETUP.md`, set `scanRoots` to
> where my repos live, verify it, and give me the URL to open.

Make the repo public and the raw URL works by itself:
https://raw.githubusercontent.com/JLRoper/agent-worktree-gui/main/SETUP.md

By hand — Node 22.5+ and nothing else, no dependencies, no build step:

    gh repo clone JLRoper/agent-worktree-gui
    cd agent-worktree-gui
    setup.cmd            # Windows: first-run checks (node / git / hermes)
    ./setup.sh           # macOS/Linux: same checks
    start.cmd            # or: node server.js

Edit `config.json` first: `scanRoots` is where your repos live (every git repo under it is
monitored), plus `host`/`port`. If `config.json` is missing the panel starts on defaults and says so.

The two gateway-connected bits are Windows-flavoured and degrade elsewhere:
`API_SERVER_KEY` is read from the process environment, else `$HERMES_HOME/.env`; the `:port` /
`● board` liveness signals read `netstat` / `tasklist`, so off Windows those two signals simply stay
dark — everything else works.

There are 50+ `tools/verify-*.mjs` harnesses, one per claim, and each is still a program: it boots what it
needs, prints what it measured and exits non-zero when the claim failed. `node tools/verify.mjs --list` says
what is there, `--only <substr>` runs the ones about a subject, `--all` runs every one with a per-harness
timeout — so a claim is one command away instead of a remembered file name. A browser harness resolves
Playwright through `tools/browser.mjs` (`PANEL_PLAYWRIGHT_ROOT` when it lives outside the repo) and
`withBrowser()` closes the browser even when the harness throws. None of them reads stdin, so they run the same
piped, redirected or under the runner — but a shell that aliases `node` to a pty wrapper (winpty prints
`stdin is not a tty` the moment it has no tty of its own) cannot start one at all; `npm run verify:all` and the
per-gate scripts beside it (`npm run verify:flicker -- --only repainters`) go through npm's own shell and the
real node binary, which is the way in from such a shell.

`npm run doctor` (`tools/check-env.mjs`) is the environment preflight, and the first thing to run on a new
machine or when a fetch or a start misbehaves: node against the engines floor, git, *the ssh git itself will
run* and the `known_hosts` that ssh reads, this checkout's origin (one `git ls-remote`), the panel's port and
pid (a stale `server.pid` is named), and the gateway. Every failed line carries its fix — the ssh/remote
section is what a "my fetch will not work" report should have pasted into it. Warnings (the panel not
running, the gateway down) are named but do not fail the run.

`node tools/verify-verdicts.mjs [project]` re-derives every row's merge verdict straight from git and
diffs it against the panel (exit 1 on any mismatch) — useful after touching the scan logic.

`node tools/verify-subagent-turns.mjs` runs the chip-attribution out of `public/app.js` against the
card that mis-filed five reviewers, then the edges around it — useful after touching how a turn owns
the subagents it delegated.

`node tools/verify-spawn-target.mjs` cuts a worktree in a throwaway repo, renames it the way the panel
renames one, and makes `lib/spawn-target.js` find it again — by the stale path, a branch, a worktree
directory name, the tag alone and a thread's slug — then checks both refusals (several matches name their
candidates, none keeps the old wording) and that the card says which tree was picked — useful after
touching what a SPAWN IN line may name.

`node tools/verify-named-tree.mjs` proves the naming ledger (the once-per-tree rename, `lib/tree-names.js`)
against a panel of its own — sandbox `PANEL_CONFIG`, spare port, sandbox `$HERMES_HOME`, stub gateway,
throwaway repo — useful after touching anything that renames a tree.

`node tools/verify-worktree-row-actions.mjs` drives the worktree row's own name-cell controls in headless
Chromium over a sandbox panel: play, name (✎), lock in that order, no ✦, the ✎'s rename prompt, and the
padlock's lock/unlock — useful after touching the row template in `public/app.js`.

`node tools/verify-description.mjs` proves the `DESCRIPTION` strip above MERGE STATE — the record's earliest-run
choice, the live half through a real spawn against a stub gateway, and the whole client half in headless Chromium
(bullets matching the merge state's own list, folded on a fresh expand, unfolded by a click and still unfolded
after a reload, folded again by a second click, a stale legacy key with no say, absent for a tree with no run) —
useful after touching `lib/descriptions.js`, the harvest in `server.js` or that strip in `public/app.js`.

`node tools/verify-merge-state.mjs` proves the `MERGE STATE` strip's own detail in a sandbox of its own — three
hand-cut worktrees (five commits off remote main and a dirty tree, fourteen commits and a clean tree, nothing at
all) over a throwaway repo with a bare `origin`, and headless Chromium over the running panel: every commit on its
own line at the full width of the row, a fourteen-commit list drawn whole and unclipped, the two file strips one
line each with their counts and their names hidden, every open/close combination of the three folds, the empty
strips absent on a clean tree, and the `DESCRIPTION` and `LIVENESS EVIDENCE` strips around it untouched — useful
after touching that strip in `public/app.js`. Point it at a Playwright install with `PANEL_PLAYWRIGHT_ROOT`;
without one it reports `BROWSER-HALF-NOT-RUN` and fails rather than passing on a half that never ran.

`node tools/verify-action-harvest.mjs` drives three real assistant turns through a stub gateway whose stream
carries the reply the way the live one does — one paragraph per text line — and then reads the job store and the
journal back: one turn carrying SPAWN, SPAWN IN, TO, WATCH, NOTE and RULE must produce one job per run-creating
action, a turn carrying a project that does not exist and a thread that is not on the board must journal each
drop with its reason and still start the spawn written after them, and a thread lookup that throws inside the
injected job store must cost only the line that touched it — useful after touching how a finished turn's lines
are read.

`node tools/verify-leftover-holder.mjs` proves the `leftover` rule's holder check end to end in a sandbox of its
own: a real panel from this worktree over two real git worktrees of a throwaway repo — one dirty with nobody in it,
one dirty with a live run in it — with the panel's own scanner and sentry, and headless Chromium over the served
board. The unheld tree must raise its leftover and the held tree must raise nothing, across a dozen ticks in which
the held tree's own counts move (which is how the false alert used to re-fire, once per count). The live holder is
seeded the way the board really gets one back: an interrupted card with a run id, re-attached by the boot reconcile
against a stub Runs API. Point it at a Playwright install with `PANEL_PLAYWRIGHT_ROOT`; without one the browser half
reports `BROWSER-HALF-NOT-RUN` and the rest still runs.

`node tools/verify-console-flicker.mjs` is the browser repro for the dark console's flicker, driven by a real run's
output: a panel of its own (spare port, own `PANEL_CONFIG`, own `jobs.json`, own `HERMES_HOME`) pointed at a stub Runs
API that plays a scripted agent turn over real SSE, so every console line the browser draws is the server's own
`jobline` frame, and a card spawned and replied to through the panel's own routes. The page records what the console
holds and where the reply box under it sits, and every wholesale write to a console with its stack. It asserts that a
live line never wipes or shortens a console that holds transcript and that nothing under it jumps, in a condensed
console with deliverables arriving and in a 🌊 console. `--label before|after` names a capture, `--root <checkout>`
serves another checkout (run `before` against a checkout without the fix), and `--compose` merges the two captures
into `C:/CodeReviews/agent-worktree-gui/console-flicker-playwright.md` with paired screenshots of the console as a
repaint left it and one live line later. Useful after touching `drawJobLine`, `paintStreamConsole`,
`conversationSignature` or anything else that repaints a live console.

`node tools/measure-console-live.mjs` is the same question asked of ONE real finished run's own transcript,
read-only: a sandbox panel of its own draws the card, then a full repaint, a reasoning POLL and one live line, and it
reports whether the console kept its rows and its place (`docs/console-live-observation.md`). `--stream` does it in the
🌊 renderer, where the reasoning is rows of the console and the poll redraws the console: there the checks also say
that the rows that did not change kept their NODES (a selection inside the console is the reader's) and that a body
which would drop rows from the middle draws nothing. Both modes gate: `--stream` is 10/10 here and 6/10 on an export
of the commit before the patch.

`node tools/verify-console-independence.mjs` gates the other half of the same complaint: a console reset by something
that is NOT about it. A panel of its own streams plain text into one or two consoles (one console; two sibling worktree
rows of one project; two projects; one project while two other folders swap rank; two cards of one row swapping places
with Stabilize reordering off) while a driver touches files in closed projects so the ranking really moves, and a
`requestAnimationFrame` sampler counts every frame in which an overflowing console is painted at `scrollTop <= 2`
(`docs/console-scroll-hop.md`). It asserts zero in every layout, and that the run measured something: every console
overflowed, the ranking moved a section or a folder (or two cards swapped places) at least three times, and a raw
re-append of an open section resets a console in this browser (otherwise it exits 2 rather than pass). On an export of
the commit before the fix it is red in the first four layouts (6 to 16 painted hops per window, every one a
`reorderProjects | appendChild`); `cards` was red until `reorderAgentCards()` moved only what was out of place.
`--only one|siblings|projects|folders|cards`, `--seconds N`, `--root <checkout>`. `test/console-independence.test.js` is
the half that needs no browser: the helpers every mover goes through, read out of `public/app.js` and run over a model
of the one browser rule behind the fault, a check that each mover still goes through them, and the combined (🌊)
layout's own rule - one box per card, a row repaint that moves nothing, and the card swap `placeRow` performs, which is
the only thing measured putting a combined console's `scrollTop` at 0 with no write behind it
(`docs/console-combined-first-line.md`).

`node tools/measure-console-expand-frames.mjs --base http://127.0.0.1:7393 --row <a row> --seconds 100 --cycles 5`
runs the same per-frame sampler against a panel that is already open, on one row the reader names: a console parked
mid-scrollback with a real wheel, a second agent created through the panel while it is read, and the project collapsed
and expanded N times. It prints, for every console an expand rebuilt, the first frame it painted (top / max / ms) and
how many frames it sat at 0, so #165's `placeBuiltConsoles` is proved on the expand case with the frames rather than
with a source read; exit 1 names any frame that painted an unparked console at 0, with the DOM op and SSE frame in
front of it (`docs/console-frames-7393-0461.md`).

`node tools/verify-console-column-fit.mjs` gates the console against the worktree chart's own column measurement, the
cause of the console that "bounces up and back down in a split second" and of the parked reader who "loses their place
somewhere else in the scrollbar" (`docs/console-bounce-column-fit.html`). A panel of its own streams the long
paragraphs a real agent writes into two cards of one worktree row (a stub that streams short lines cannot show it: a
short line is already its own max-content width); one console follows its run, the other is parked with a real wheel.
It calls `fitColumns()` on the open table three times between frames, then runs 30 s of the board's own clocks with a
file written into the worktree every 3 s, sampling what every frame painted. It asserts that no measurement moves either
console, that no frame paints the following one more than two lines off its newest line, that the parked one never
leaves the reader's line, and that the run measured something (scrollback, a park the page recorded, at least three
measurements, a planted fall the recorder sees). `--seconds N`, `--root <checkout>`, `--json <file>`, `--headed`. On
an export of 0.46.8 it is red: one `fitColumns()` takes the following console from 716/716 to 147/716, and 18 of 18
measurements in the window move a console by 604-1139 px. `test/console-column-fit.test.js` is the half that needs no
browser.

`node tools/measure-stream-jitter.mjs` asks the console question while the tokens are still arriving, per second,
which is when a reader is actually watching: a sandbox panel and a stub Runs API play a generated reply, a `state.db`
of its own grows the reasoning under it, and headed Chromium in a profile of its own counts how many console rows were
REPLACED versus rewritten in place (every row is tagged before a repaint and counted after it), how many of the
reasoning pane's rows survived its poll, scrollTop jumps with no input behind them, selection survival, rAF pacing,
long tasks and DOM mutations — then repeats the whole measurement with the stream paused and compares. `--mode
stream|think` picks the renderer (`docs/jitter-streaming.md`).

`node tools/merged-branches.mjs` lists every local branch with the merged or open PR that owns it, and
`--prune` deletes only the branches a **merged** PR accounts for. It decides from PR state because git
ancestry cannot see the merge: the repository ruleset requires linear history, so a PR lands as a squash or a
rebase and GitHub re-creates the commits, which leaves the branch's own SHAs off main and its tip a
non-ancestor forever. **"Ahead by N" is never a merge signal in this repo**, and "0 ahead" is not proof of a
merge either — a branch cut from main with nothing committed reads the same way. So a branch no merged PR
names is reported and left alone, as are the default branch, branches checked out in a worktree and branches
with an OPEN PR; `--prune` deletes local refs only, never a remote branch, a tag or a worktree — useful when
the fleet's merged worktrees start to pile up.

`.githooks/commit-msg` refuses a commit subject that does not name a symptom (`wip`, `fix`, `updates.`, a
trailing full stop, anything under 12 characters). This repo sets `squash_merge_commit_message =
COMMIT_MESSAGES`, so a squash lands the branch's own commit subjects as lines in main's history: a subject
written as a private note becomes permanent. Install it once per clone — `npm run hooks:install` runs
`git config core.hooksPath .githooks`, and that repo config covers every worktree of the clone — useful before
handing a branch to another agent. The hook is **local**: it binds this machine and this clone only, and this
repo has **no CI**, so nothing refuses a bad subject at PR time either; its own author can also bypass it with
`git commit --no-verify`. The index stores the script executable (mode 100755), so a non-Windows clone runs
it without a manual `chmod`; if a checkout ever loses the bit, `chmod +x .githooks/commit-msg`.

`.githooks/pre-push` refuses a push whose branch is not above its base's version: it runs
`node tools/version.mjs check`, which compares HEAD's `package.json` with the version at `origin/main`'s current
tip. A branch that carries commits and did not move the number is refused, and so is a branch that is merely
behind main (it still holds the number it was cut at); a branch above the base passes, and main itself passes
because it has nothing to land. A pass prints what it compared — branch version, base ref, base version — so a
run that says nothing is never read as a pass. The level is a judgement the landing agent makes from the diff
and lands in the same PR as the change —
`node tools/version.mjs suggest` advises, `apply <patch|minor|major>` writes the one place the version lives,
and `docs/versioning.md` is the scale. The merge prompt tells the landing agent to do it. Same install covers
both hooks, and the same `--no-verify` bypasses this one.

`.githooks/pre-push` also refuses a commit that names a folder on the machine that wrote it. A drive-letter path
— in either separator, in the JSON-escaped form a `.json` file stores, or inside a `file://` URL — resolves on
one machine only: the next reader cannot open it, a scratch folder like `AppData/Local/Temp` is pruned by the next
run, and once it is a commit on main it is permanent history nobody corrects without rewriting it. The paths
arrive by accident — an agent pastes the report it just wrote into a doc, a probe prints the tree it ran in, a
changelog line quotes the commit subject that named one. `node tools/absolute-paths.mjs` scans the tracked files
and exits non-zero with the file, line and form of each one; the hook runs it with `--rev` on every ref being
pushed, so it judges the tree the push would SEND, not the dirty tree beside it. The files that already carried
one before the gate — landing notes, review captures, test fixtures — are recorded in
`tools/absolute-paths.allow`, one line each with the count it held and the reason it is there. A file that grows
past its count is refused, so a frozen record cannot quietly gain a newer path; a file nobody recorded is refused
outright. `node tools/absolute-paths.mjs --draft` prints the line to paste when a record has to keep one, and an
entry with no reason is a refusal, not a pass.

A landing's **last step is `npm run land`**, run on the base branch after the merge. It renders `CHANGELOG.md`
from the base's own history — the shas the merge just made, never the branch's — commits only that file as a
docs commit (no version, no tag), pushes the base with the render, and proves itself by re-rendering
(`changelog: CHANGELOG.md is current — N releases`). It refuses on a branch, on a dirty tree, on a base that has
moved, and on a render that would name commits the base lacks; a second run prints `nothing to render`, commits
nothing and leaves the tree clean. `npm run land:check` is the gate shape and writes nothing. This is the whole
step: it replaces "now remember to run `npm run changelog` and commit it" with one command the landing path runs.
The render is incremental — the sections `CHANGELOG.md` already carries are kept and only the releases above them
are rendered, which is what keeps the step inside a command's foreground cap on a history this size;
`node tools/changelog.mjs --full` rebuilds the whole history when that is what a reader wants.
The hook enforces it: a push that would land the base branch while `CHANGELOG.md` is stale is refused by
`.githooks/pre-push`, and the refusal names `npm run land`. A worktree branch's changelog is the base's business,
so only a base push is gated.

Those two hooks are the repo's own; the panel adds three more gates on top of them — the project's two push
controls (`pushPermissions`, on the card and in Settings → Repo), the pre-push hook it installs into
`<git-common-dir>/wtgui-hooks/`, and the permission box that hook parks a push on — plus the host's ruleset on the
default branch. All of them, in the order a `git push` meets them and with what waives each, are enumerated in
[docs/pushing-to-a-remote.md](docs/pushing-to-a-remote.md).

`node tools/verify-charter.mjs` seeds a charter from a store full of rules and notes, checks the prescribed
headings and the cap, checks that the whole file is in the per-turn briefing while the polled state carries
only its path, size and mtime, drives all three writers (the reader's save, a `CHARTER:` line through the
harvest, a standing rule changing) and both refusals (over the cap, and a save that read an older file) — then
boots a real instance on a scratch port and exercises `GET` and `PUT /api/assistant/charter` over HTTP,
including the `413` and the `409`, without touching the live panel — useful after touching the continuity file.

`node tools/verify-chart-top-count.mjs` builds a throwaway repo with 25 worktrees whose activity ages are known
to the day — created in name order, with a scrambled set of commit dates, so a chart that draws "the first N the
scan returned" fails — and drives a sandbox panel plus a headless Chromium over it: the fallback a `config.json`
still carrying the retired `hideOlderThanDays` gets (10, never 0), the ignored legacy key named in the settings
sentence, the top 10 at the default with a same-timestamp tie at the boundary decided by name, the arrow invisible
and unclickable until the chart is hovered — a labelled pill carrying the real count ("show 16 more") — one click
drawing every row in the same order they were chosen, the reload that has to come back with that choice, the
Settings control writing `config.json` and the chart redrawing from it (10 → 3 → 12), a count larger than the list
drawing all of it, and `0` putting every row back with no arrow left behind. Point it at a Playwright install
with `PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright>` (e.g. the `heroes-js` checkout on this box);
without one it prints `BROWSER-HALF-NOT-RUN` and **fails** rather than passing on a half that never ran —
useful after touching the chart or the count.

## Two halves

### Monitor (read-only)

Worker threads scan the projects; the HTTP layer never runs git itself. Rows are patched
individually over SSE and flash when something changed.

**Projects are discovered, not hard-coded.** Every git repo under `scanRoots` (config.json) is
monitored, and the project list is ordered by how recently it was worked on — the newest of the
repo's last commit and the newest file edit inside any of its worktrees. Non-git directories are
listed in the footer as skipped rather than silently ignored. An entry in `projects` overrides what
discovery finds for that name (heroes-js carries a `prRepo`).

**Where the branch and PR links come from.** Not from this code: a host record in
`logs/hosts.json` (merged over the committed `hosts.seed.json`) says which host a project lives on and
carries the templates every link is built from, so a GitHub repo and a `git.sefl.com` one link to their
own pages without either shape being written into the panel. A project with no mapping gets plain text
and the reason instead of a guessed URL, and its header chip is where you fill one in — press it to read
the project's remote and confirm the mapping it proposes. The tokens, the precedence, the `api` block
and the landing doctrine are in [docs/hosts.md](docs/hosts.md).

**Projects are grouped under their folder.** Each scan root is an accordion
(`C:\ProjectDevelopment\` by default) holding every project that is actually inside it; a project
that lives outside every configured root — an explicit `projects[]` entry can point anywhere —
gets its own sibling accordion for its parent folder, so nothing is ever filed under a folder it
is not in. The folder header carries the aggregate chips (projects, worktrees, unmerged, dirty,
live), a **Collapse all / Expand all** button for the projects inside it, and a green **+** that
opens the folder's own row: type a repo name (`name`, or `owner/name`) and press Enter to clone it
over SSH into that folder (`git@github.com:<owner>/<name>.git`), or press **New local project** to
make a brand-new repository there instead — `git init` on `main` plus one README commit, so the
folder has a base ref the board and a spawn can read. The folder itself collapses from its
title line; the collapsed set is remembered in localStorage.

**Every project starts minimized** to its title line — click the line (or its chevron) to open it,
and the projects you opened are remembered in `localStorage`, so a reload or a resync keeps your
layout. The title line keeps the per-project chips (merged / unmerged / no commits / dirty / live /
open idle / serving / safe to remove), so a minimized project still reports its state at a glance.

**Cadence is adaptive.** One 1-second ticker decides what is due per worktree:

| Cadence | Applies to | Default |
| --- | --- | --- |
| liveness | the evidence chips (files / hermes / board / port) on every row — no git involved | `liveSeconds` (5) |
| active | live session, open-but-idle session, dirty/untracked files, unmerged work, verdict not yet computed | `worktreeSeconds` (5) |
| dormant | merged / no-commits / on-main and clean | `dormantSeconds` (30) |
| full | project meta, worktree discovery, expensive per-worktree fields (cherry, reflog, commit list, PR) | `slowSeconds` (60) |
| fetch | `git fetch <remote> --prune` per project | `fetchSeconds` (600) |

Re-reading every dormant tree every 5 seconds cost ~100 git processes per pass and returned no new
information. The pool also refuses to duplicate a worktree's scan and serialises two scans of the
same worktree, so the cheap and expensive passes can never race into the same row.

**Rows are sticky.** A worktree is dropped only after `git worktree list` has omitted it on two
consecutive discovery passes, and never when that call itself failed or came back empty — a
transient git hiccup cannot blank the table. New worktrees appear on the next discovery pass.

**A row is a tree this project OWNS**, and ownership is the folder, not the repository. `git worktree list` answers
for the whole *repository*, so a tree cut from this repo anywhere on disk is in its answer — a lander's comparison
trees under `%LOCALAPPDATA%\hermes\cache\scratch\land-check\`, or anything `git worktree add ../…` left beside the
checkout — and boarding those drew bare basenames with no tag, detached HEADs and duplicated `land/*` branches as if
they were this project's work. Only a path at or under the project's own folder becomes a row: a tree outside it is
absent from the header counts, from the UNMERGED arithmetic and from the merge / rename / delete controls rather than
drawn and explained away, because every one of those controls hangs off a row and none of them would be right for a
tree the panel cannot name. `outsideTrees` on the project record (`/api/state`) carries how many the last discovery
left off, the panel log names them, and a row an earlier build already boarded outside the project is dropped on the
next discovery pass instead of after the usual two — the two-pass grace is for a git hiccup about a tree still owned.

Per-worktree verdict:

| Verdict | Meaning |
| --- | --- |
| `MERGED (N commits)` | the branch really did carry commits and they are now in remote main (reflog evidence; N counts only commits the branch itself made, not main commits it merged in) |
| `NO COMMITS` | the branch never moved off its creation commit — there is nothing to merge, and nothing was merged |
| `ON MAIN` | this is the primary checkout of the main branch |
| `UNMERGED (N commits)` | carries commits not on remote main — the badge is a control: roll it into its parent, open a PR, have an agent check whether the change is already on main (deleting the tree when it is), or ask where it goes |

`MERGED` is only claimed when the branch has commits of its own **and** they are in remote main. A
worktree whose branch has zero commits (a freshly made `wtgui/…` tree, or a branch created and never
committed to) reports `NO COMMITS` instead — and is deliberately *not* counted as safe to remove, so a
new worktree is not swept away. The discriminator is the branch reflog: `git reflog show <branch>`
has exactly one entry for a branch that never moved, and more for one that did.
| `?` (grey, dashed) | verdict not yet computed / reclassifying |

Liveness is **evidence-based**, never a generic "some process is running":

- `⧉ hermes` — a Hermes session in `$HERMES_HOME/state.db` whose `cwd` is this worktree and whose
  `last_activity_at` is within `liveMinutes`
- `● board` — an `.agentboard/{PID}.json` entry whose PID is alive right now
- `:port` — the `API_PORT` declared in this worktree's `.env` is actually listening
- `✎ files` — a dirty/untracked file was edited within `liveMinutes`

A row is **live** only if one of those fired. An open-but-idle session shows as grey `⧉ N idle`
and is counted separately ("open idle" chip). `MERGED` + clean + not live = "safe to remove".

#### What a worktree is called

A tree is cut from the prompt, so its name starts as the reader's first sentence cut at 24 characters —
usually mid-word. Hermes names the *session* from the work a moment later, and the panel gives the tree that
name **when the run that cut it has settled** — `done`, `failed` or `cancelled`, with no live run still standing
in the tree (git will not move a directory a live shell holds, so an attempt on an earlier event is deferred,
not lost): the directory (`git worktree move`) and its branch (`git branch -m wtgui/<slug>-<tag>`, the six-hex
tag kept). It waits for the settle, and never names the tree mid-turn: a title can exist while the turn is still
going, and a tree moved under a live turn takes the reader's path and the turn's own record with it — measured
on this panel's own dogfood run, which renamed a tree to *"Commit notes.txt and open PR"* **inside the first
turn**, for a run whose conclusion was that there was nothing to commit and no PR to open. That name is set
**once per tree** and the "once" is a record, not a hope — `logs/tree-names.json` beside the job store
(`config.treeNamesFile`, see `lib/tree-names.js`), keyed on the tag every rename keeps, holding who named the
tree and when. Four rules make the once a fact:

- **A tree the panel cut is written down at the cut**, before `git worktree add`, naming the run it was cut
  for — so a tree is never visible as "unnamed" while the run that owns its name is still starting, and only
  that run's first title may take it.
- **A tree the panel did not cut is seeded, never renamed.** Every tree `git worktree list` answers with that
  has no entry is written down at boot, and on every later listing, under the name it was found with: the
  fleet that existed before this ledger — every tree in this repository's own `.worktrees/`, every tree another
  tool cut — reads as named from its first moment. A run started into one of them cannot rename it, whatever
  `existing` it claims.
- **A landing settles it.** A rename that lands, a rename that finds its target directory already taken, and a
  reader's own rename all settle the record, so no later event of that run and no later run can move the tree
  again. The project's own checkout is never recorded: its name is the folder's.
- **A title that promises work is declined, and written down.** A session title is sometimes the request rather
  than a summary of what was done — *"Commit notes.txt and open PR"*, *"Land unmerged work onto main"* — and a
  tree must not be named after a deliverable the panel has not verified (a commit on the branch, a branch on the
  remote, a PR on the branch). `titlePromise` in `lib/worktree-naming.js` reads each clause's own verb: an
  action that promises a commit, a push, a PR, a merge, a landing, a deploy or a release is refused, while a
  title that merely mentions one (*"Read-only review of Bitbucket PR #1"*) is left alone. The refusal is
  recorded as an `offered` entry beside the cut record — the `✎` tooltip says the title was offered and
  declined — and it does **not** spend the tree's one name: a later settled title that describes the work can
  still take it.

The record is what the board's row reads, so the tooltip on `✎` says who named the tree and when. A second run
started into a named tree cannot rename it: it would move the directory and the branch out from under the run
that already lives there, which is how one worktree ended up with a directory named one thing, a branch named
another, and three live cards each spelling a different branch.

A rename moves the panel's **records** of the tree, not only the directory: `lib/jobs.js` `repointPath` follows
the move in every card that ever ran there — `cwd`, `ownerPath`, `worktreePath`, the job's `branch`, the measured
`tree.{path,branch}` and the `completion.{worktree,branch}` payload — and stamps `renamedFrom` on the two that
quote where the work is, so an earlier turn's notice says *renamed from …* rather than quoting a dead path. A card
that was **already** stale when the panel booted (a restored record over a tree an earlier process renamed, or one
another tool moved) is reconciled once the boot seeding has written the fleet down: `reconcileTreeRecords` resolves
it through the naming ledger by the six-hex tag a rename keeps, and a record nothing can place says plainly that
its path is gone and the tree was renamed or removed — it never keeps quoting the old name as if it were live.

A tree whose directory carries **no `-<hex6>` tag** is never renamed, automatically or by hand: the tag is the
ledger key and the one part of the name a rename keeps, so a bare name would have to be given an invented tag (a
second identity for a tree that already had one) and its record keyed on a path the rename then moves out from under
itself. `POST /api/worktree/rename` answers `400 … carries no -<hex6> tag`,
and the automatic half skips the tree entirely (logging the reason once); rename the directory yourself if it needs
another name. A directory that *is* six hex counts as the tag being named, which is the same answer.

One button sits beside the worktree name, and it is not automatic:

- `✎` — name it by hand. It opens a box with the session's title offered and takes anything typed; the
  rename itself is `POST /api/worktree/rename` (the branch always, the directory when nothing holds it
  open), and the result is written down as the reader's name.

The rename refuses with `409 an agent is running in that worktree (<id>) — stop it first` while a run is
live in the tree, whichever half asks, and `409 <name> already exists` when the target directory is taken.
Nothing else about a tree is touched: the branch and the files are always the reader's.

`node tools/verify-named-tree.mjs` drives all of this end to end in a sandbox of its own — its own
`PANEL_CONFIG`, its own port, its own `$HERMES_HOME` and a stub gateway — with a throwaway repo: run one
names the tree, run two into the same tree leaves the name alone, a restarted panel with a *different*
title for that tree's run still cannot rename it (with a tree nobody has named yet renamed by the same
sweeper in the same window, so "untouched" cannot mean "the sweeper was asleep"), the 409 holds while an
agent is running in the tree, and the ✎ renames once by hand, keeps the tag, and records the reader. It
prints which parts are driven rather than inspected. Nothing
outside the sandbox is touched: the live panel on 7331 and the gateway on 8642 are never used, and no
branch of this repository is renamed.

#### What a worktree was started to do

The other half of a row's git story sits above MERGE STATE: a `DESCRIPTION` strip quoting the opening of the
**earliest** run's brief in that tree — what the branch was started to do, in the reader's own words, rather
than what the branch looks like now. Two sentences of it, verbatim, as a **bullet list — one bullet per
sentence** — plus a dim line naming the run it came from.

The text is extracted once and written down beside the job store (`logs/descriptions.json`, see
`lib/descriptions.js`), keyed on the six-hex tag a rename keeps, for the same reason the naming ledger is: the
job store keeps only the most recent ~80 runs, so a description computed at render time would empty itself the
moment a tree's earliest brief aged out. The first record for a tree also **wins** — a follow-up run into the
same tree ("land it and write the report") is not what the branch was for, so it cannot rewrite the goal. The
record carries the tree's full path and branch alongside the tag, so the file says which tree it describes.

The strip is the same kind of thing as the two under it: `ul.git-list`, one fact per `<li>`, with the head's
own line repeated as the first bullet and riding on the head line while folded. It starts **folded** — the
first bullet is what a reader wants without opening anything, and three one-line heads cost a row far less
height than a block of prose above the agents. Unlike the two strips under it, the rows a reader **unfolded**
are remembered per row in `localStorage` (`wm.openDescs`, an absent key meaning every row folded). That is a
new key rather than an inversion of the older `wm.closedDescs`: the old set was written by a build where every
strip started open, so it describes a layout the board no longer has. Nothing is invented: a brief with no
sentences is cut at a word boundary, the panel's own "Work in …" wrapper is stripped, and a tree the panel has
no run for renders **no strip at all**.

`node tools/verify-description.mjs` proves it in a sandbox of its own — a seeded job store (two runs in one
tree, one in a hand-cut tree with no tag, and a tree with no runs at all), a real `POST /api/agents` against a
stub gateway for the live half, another into an existing tree to show the goal is not rewritten, and headless
Chromium (Playwright) over the running panel for the bullets and their measured family, size, colour and column
against the merge state's own list, the fold on a fresh expand, the click that unfolds it, the reload that
keeps it open, the click that folds it again, a stale legacy key, and the absent strip. Point it at a Playwright
install with `PANEL_PLAYWRIGHT_ROOT`; without one it reports `BROWSER-HALF-NOT-RUN` and fails rather than
passing on a half that never ran.

#### What the merge state strip unfolds to

`MERGE STATE` is the strip between those two — the row's verdict and the git facts behind it, folded to one line
until it is opened. Unfolded, it reads top to bottom as three things, in the order a reader wants them:

- the merge facts, one per line: the verdict, `cherry +N/−M`, the branch's reflog count, whether the branch ever
  carried its own commits, the remote branch, the last commit. The head's own summary is the first bullet while
  the strip is open, and only the head line while it is folded.
- **every commit the tree carries off remote main**, under a heading naming the remote and the diffstat, one
  commit per line — short sha, then subject — at the **full width of the row** and never clipped. A tree with
  fifty commits makes a long list and the panel scrolls; nothing is hidden to keep the row short. These used to
  be one of three `<div class="col">` blocks in a flex row (`tr.detail .cols`, `min-width: 300px`), where a long
  commit list was squeezed into a ribbon beside the changed files.
- `MODIFIED (N)` and `UNTRACKED (N)`: one line each, carrying their count, with the file names folded away until
  the strip is opened. Each folds **on its own** — opening `MODIFIED` moves neither `MERGE STATE` nor `UNTRACKED`,
  and folding `MERGE STATE` does not forget which of the two was open (the open set is keyed per row and per kind,
  `state.gitSubOpen`). A clean tree, or one with nothing unmerged, renders no strip at all rather than an empty one.

### Tree kinds and the turnover policy

Every tree the panel cuts records **one of three kinds** beside its parent, at the cut (`lib/branch-kind.js`,
`logs/branch-parents.json`), and the kind decides where its work goes:

- **turnover** - the FEATURE CONTAINER: the tree standing on a turnover branch (`YYYYMMDD_HHMM_<phrase>`, or
  `YYYYMMDD_HHMM_<TICKET>_<phrase>` for a real ticket), cut from the project's base under the project's
  `turnoverPolicy` and registered under the project's turnover list. A **lone turnover is this same tree**: a row whose
  work needs no children cuts the container itself and the worker works ON it, and children may be added at any time.
  It lands by pull request as the container.
- **research** - a tree cut to answer a question. LOCAL ONLY: it commits, is copied out and released. It never merges,
  never pushes and never opens a pull request; a push from it can be lifted per tree.
- **implementation** - a tree cut to change code, from the branch it merges into. LOCAL ONLY too, and it never pushes
  without a per-tree grant. It may stand under any parent kind, and is never re-pointed at another branch.

**The kind is STATED on the SPAWN line, never derived.** Every SPAWN that cuts carries `KIND research|implementation|
turnover`; a line without one is refused by name with those three words as the remedies, `planCut` only validates the
word, and the one shape a cut refuses is **implementation at the repository root** (cut the container with
`KIND turnover`, or name its turnover branch). A queue row may carry its own `kind`; the line governs, and a mismatch is
refused in the row's name. A `SPAWN FROM <sha>` is refused - name the branch or the remote - and `SPAWN FROM origin/main`
records its parent as `main`. Before a cut from main the panel fetches and compares the checkout with its upstream:
clean and behind is fast-forwarded automatically, dirty or diverged raises the permission card with stash-and-ff,
cut-from-remote or cancel.

The full model, its refusal sentences and the tests that pin them are on one page:
[docs/tree-kinds.md](docs/tree-kinds.md). The row's Kind column draws T for the container, R and I for the two local
kinds (press R or I to lift that tree), and the chart hangs a tree under the branch it was cut from. The end-to-end flow
- one worker per worktree, the parent as the only merger, the gate and one pull request after every child - is in
[docs/turnover-workflow.md](docs/turnover-workflow.md). The same page carries the two done rules a research tree needs:
its local commit, and the reviewed PR a review row waits on.

#### Sweeping the branches whose work has landed

A local branch whose tree is gone is retired by nothing: the registry prune only drops a name that resolves nowhere, and
`merge-base --is-ancestor` answers "unmerged" for every squash landing, so `npm run sweep:branches` reads the one fact a
rewrite leaves behind - whether every file the branch touched is byte-identical to the base (`sweepFate` in
`lib/turnover-prune.js`). It is a DRY RUN by default: it prints every local head of the checkout with its ahead count,
its last commit and the byte-identity verdict that decided it (pile 1 landed and safe to delete, pile 2 the only copy of
work the base does not have, kept by a fact, awaiting your ruling on `backup/`), writes that plan as an audit with
`--json <file>`, and removes NOTHING; `--apply --plan <that file>` removes only the pile-1 rows the plan lists,
re-measuring every one first and refusing by name a branch whose tip moved since the dry run (a `cleanup/*` row goes
only when the press also names `--include cleanup`). It refuses a branch a worktree stands on, one a live run holds, or
one whose tree has uncommitted changes, whatever any pile says; it never touches `salvage/`, `keep/` or `backup/`; and it
never pushes, never deletes a remote ref, never touches the registry and never removes a worktree. The same plan is one
press away on the board: the `sweep...` control beside a project header's "N turnover branches with no tree" chip opens
the dry run's own lines - `planLines` from `lib/sweep-landed-branches.js`, the same producer the command prints from -
and the bar's SECOND press posts that plan back through the same apply loop, re-measured, so the panel and the terminal
cannot disagree about a branch.

### Agents

The **New agent** card starts one Hermes agent in its own worktree and streams the turn live. An agent
is a **run on the Hermes gateway's `api_server`**, not a spawned CLI:

    POST http://127.0.0.1:8642/v1/runs   {input, session_id, cwd, model?, max_turns?, run_budget?}
    GET  /v1/runs/<id>/events            SSE: tool.started / tool.completed / message.delta /
                                              approval.request / run.completed|failed|cancelled
    POST /v1/runs/<id>/steer             inject guidance into the live turn
    POST /v1/runs/<id>/stop              cooperative interrupt
    POST /v1/runs/<id>/approval          answer the flagged command a run is parked on

`Preview request` shows the exact body before anything is sent. The **model** field is a menu built
from the provider list Hermes itself fetched (`provider_models_cache.json`, refreshed by
`hermes model --refresh`), grouped by provider, with `(default: <the configured model>)` first — that
entry sends no `model` field at all, so the run uses the gateway's own model. The menu's tooltip says
how many models and how old the list is; a provider that was never picked falls back to the catalogue
that ships with Hermes. Each entry also carries a 0-10 `★rating` and its price in and out per 1M tokens,
from ONE table (`providers[].pricing` on `/api/models`) composed in `lib/model-prices.js`: the panel's
own copy of the gateway's inventory, as rebuilt by Settings → Gateway → **Models & prices** → **Refresh
models & prices** (one gateway call re-fetches the provider list and rebuilds the price table from the
same answer),
with the repo's committed `data/openrouter-model-prices.json` filling what that inventory does not price
and the 0-10 benchmark rating it does not carry (`python tools/openrouter-prices.py` refreshes the
snapshot; stdlib only, no key needed for either public source). The spawn form, the assistant's model
setting and a card's model readout all open the same list from that one table; with no price anywhere the
rows simply show no prices or ratings, never a zero.

The gateway has to be up and keyed:
`POST /api/agents` answers **503** with the gateway's own reason rather than creating a card that
never starts. The New-agent header says which it is — `api: up · steer` plus the gateway address, or
`api: down`.

Semantics, all verified against real runs:

- **Refused up front**: a repo with no commits (unborn HEAD) cannot host a worktree, because
  `git worktree add` needs a HEAD to branch from. The server refuses with that reason instead of
  letting a run start in a tree that cannot exist.
- **The worktree is the panel's.** A run carries a directory, not a `-w` flag, so the panel runs
  `git worktree add -b wtgui/<slug>-<tag> <repo>/.worktrees/<slug>-<tag>` and passes that path as the
  run's `cwd`. Nothing removes it afterwards — the branch and tree are yours to keep, review or
  reclaim.
- **The gateway must bind `cwd`, not just accept it.** Both the system prompt and the
  terminal/file tools need the requested workspace. Current canonical runs require the
  cwd-only gateway proposal in [docs/hermes-run-cwd.md](docs/hermes-run-cwd.md), which is
  prepared for review, not automatically installed. The older combined
  `docs/hermes-runs-api-knobs.diff` targets a legacy factory that canonical runs bypass.
  Without working gateway support, the header chip warns and the prompt retains its
  directory safeguard; neither a warning change nor a `cwd` JSON field proves tool isolation.
- **Output** is the run's event stream: each tool call with its argument preview, the assistant's text
  as it arrives, approval requests, and a closing line with tokens and exit. Tool results are the
  gateway's redacted, 500-character preview (the full payload stays in the session transcript).
- **Every tool result is one box, folded until you open it.** Its header names the tool or file,
  counts its lines and is its only read/fold control. A long result starts with a capped preview
  (`40 of 64 lines`, or `40 lines · preview` when its total is not known); opening the header reads
  the complete stored result into that same box and updates the count. No separate hidden-lines
  link, duplicated preview or tool re-run. Closing and reopening uses the retained full result,
  with fold and parked scroll state preserved through repaints. A diff keeps its hunk windows
  inside the box: new lines on the left, old on the right, and `+3 −2` in the header. Everything
  wraps. The result's own `↳ tool · 3.27s` line and any genuine gateway-truncation warning remain
  outside; the full stored text never enters the console's capped ring buffer.
- **A skill is written, not dropped in.** The lines of a skill's result (`skill_view`, `skills_list`,
  `skill_manage` — the longest thing a run hands the console at once) type out at Settings → Display →
  **Stream display speed**, like the agent's prose and its reasoning, and walk in at **Stream line rate**.
- **A tool's output waits for the thought before it.** With **Stream display speed** on, a tool call and its output are
  not written into the console until the reasoning in front of them has finished typing (`tools/verify-thinking-stream.mjs`).
- **Reasoning, skill output and the console have their own colour and size** (Settings → Display), and every
  reasoning section stands an empty line below whatever came before it (`tools/verify-text-styles.mjs`).
- **Cancel** posts `/v1/runs/<id>/stop`; stopping is cooperative, so the card settles as `cancelled`
  when the turn actually ends.
- **A run can outlive the panel.** Restarting the panel marks in-flight cards `interrupted` and keeps
  their run id — the run itself keeps going inside the gateway.
- **Hard cap**: anything still running after `jobMaxRuntimeSeconds` is stopped and marked failed.
- **Minimize**: click a card header to fold it, or use `Minimize all` / `Expand all`. Folding is
  remembered in `localStorage`, so a reload does not spring everything back open.

#### Starting an agent in an existing worktree

Every worktree row carries a small green **▶**. It aims the spawn card at that worktree and ticks
*run in that folder as-is*, so the agent works **there**: no new worktree, no new branch — which is
what you want when a worktree already exists and you just need a session inside it. The card says so
("runs IN … (no new worktree)"), the agent card is tagged `in existing worktree`, and replies keep
going to that same directory. Unticked (or started from the green **+** by a project name), the
behaviour is unchanged: a fresh worktree under `.worktrees/`.

#### Which agent is working in which worktree

A row whose worktree has an agent you started from this panel shows a green `⧉ panel` chip — click
it to jump straight to that conversation in the Agents section (it expands first if you minimized
it). While the agent runs, the row counts as live and is polled at the active cadence.

This mapping is the panel's own: each job records the worktree it was created for (`ownerPath`) and the
project it came from (`projectPath`), so a card is filed under its row the moment it exists instead of
waiting for a scan. The `⧉ hermes` signal (which matches on a session's recorded cwd) still cannot
place a panel-started agent on its own, because those sessions record no usable cwd. `⧉ panel (done)`
means the agent that ran there has finished but is still in the panel's list.

#### Reviving a session the board lost

A conversation outlives the panel's job store. The run lives in the gateway, so clearing a card, a
fresh clone or a reset `logs/jobs.json` leaves the row still saying *Hermes session open here but
idle (1)* with nothing to click — the count came from the session store, the card came from the
panel. The row detail now lists those sessions by name under **Sessions N here, no card on the
board**, each with a `revive` button.

Reviving writes one job record whose `thread` is the session id, so nothing is copied: the
conversation is already in the gateway, the card shows the last exchange so you recognise it, and the
reply box runs another turn on the same session — as if the card had never gone. It is deliberately
not automatic: a worktree collects every session ever run in it, so auto-attaching would refill the
board with months of finished conversations. One click, one session.

The list uses the same attribution as the row's own liveness claim, so a session appears only under
the row it is already being credited to (a `wtgui-*` session records no usable `cwd` and is placed by
its newest tool calls). `GET /api/sessions?path=` answers the same question for a script, and a
revive is refused (409) when that session already has a card.

#### How many sessions the CLI lists

`hermes`'s in-chat `/sessions` and `/resume` browser listed **ten**, whatever the store held — a
literal `10` at every call site, not a retention limit. Nothing is deleted at ten: the store on this
box holds 160 sessions, and nothing prunes them (`sessions.auto_prune` is off by default). Settings →
**CLI session list** sets `sessions.list_limit` (1–500), writes that line into `config.yaml`, and shows
what the store actually holds so the question answers itself.

Hermes has no such key upstream, so reading it is a local patch
(`docs/hermes-cli-session-limit.diff`; re-apply after `hermes update`). The row notices a missing patch
and says the number is being ignored instead of pretending it took effect.

#### Files an agent produced

An agent that writes something a person will *open* — a markdown doc, a SQL script, a key — gets a
`📄 N` button in its card head, right after the worktree name. The same list carries URLs the agent
hands over (a dev server it started, a page it built), in the order they were delivered, so a test
instance and the document explaining it sit together.

Each row is the name (or the URL) and three actions: click it to open (a file in an editor, a URL in
your browser), `copy` for the full path/URL, `✕` to delete — which asks first, and removes the file
from disk as well as from the list. The exact path is on hover rather than in a column, because the
name and the two buttons are what you actually use. Drag the corner of the popup to make it bigger;
it stays open while the card repaints under it.

Only deliverable extensions count (`.md .txt .sql .csv .json .yaml .key .pem .sh .ps1 …`) for files,
from two sources: every `write_file` result, and — once a turn ends — the untracked files git reports
in the run's directory, which catches `cat > x.sql` and `sqlplus @script`. URLs come from what the
agent says in its own words (tool output is full of links that are not deliverables), capped at 12.
Edits to existing tracked files are not artifacts. The list is persisted with the job, so it survives
a panel restart.

#### Replying to an agent, and steering it

Each card is a conversation. Every agent runs on a named thread (`wtgui-<words>-<id>`) which is the
run's `session_id`, so a reply continues the same Hermes session:

    run 1   POST /v1/runs {input: <prompt>, session_id: wtgui-...-abc123, cwd: <worktree>}
    run 2+  POST /v1/runs {input: <reply>,  session_id: wtgui-...-abc123, cwd: <same tree>}

While a turn is **still running** the reply box's primary button is **Steer turn** — `Ctrl+Enter`
(`⌘+Enter` on a Mac) is that button's press. The text goes into the LIVE run and is read at the agent's next tool
boundary, so the turn changes course instead of queueing behind it. **Queue reply** is the explicit "send
this when the current turn finishes" path — and `Enter` is that same press from the box, so a reply can be
held for the next turn without leaving the keyboard. Where the card offers no steer — nothing running, or a turn
the gateway will not take one for — `Ctrl+Enter` adds a line at the caret instead, and `Shift+Enter` is always a
line. A steer that arrives after the last tool boundary comes back as
`pending_steer`, and the panel puts it back in the reply box, unsent, rather than dropping it.

When nothing is running the button is **Send reply**: it starts the next turn on the same session, in
the same directory. Replies inherit the first turn's model; threads are real Hermes sessions, so they
appear in `hermes sessions list` like any other.

#### The turn's usage

Above the reply box, a turn shows the same readout the CLI prints above its prompt:

    ~357K/1M │ [████░░░░░░] ~36% │ ◎ 99.0% │ ◷ 4.2s │ ↑ 231 t/s │ compressed ×1

Context occupancy with a 10-cell bar, prompt-cache hit rate, mean model latency and throughput. It
arrives as `run.usage` after each `tool.completed` — so it follows a turn while it is still running —
and again inside the terminal event's `usage`. Every segment is optional and omitted when the gateway
has no figure behind it (`~` marks an estimated context, never a fabricated `0%`), and a card from a
gateway without the local patch shows no row at all instead of zeros. `compressed ×N` appears only
after a context compression.

These are projections of the gateway's agent object, not fields the run stream carries: the gateway
half is in `docs/hermes-runs-api-knobs.diff`, which has to be re-applied after `hermes update`
replaces `gateway/platforms/*.py`.

#### Approvals

A run that hits a flagged command parks at `waiting_for_approval` and emits `approval.request` with
the redacted command and the choices the host allows. The question appears **under that turn's console
output** as a raised box with those exact choices; answer it and the box collapses to one line
(`✓ approved once: <command>`, red `✕` for a denial). The panel never widens the choice list.

Two gateway settings decide whether anything asks at all:

- `security.approval.transport: builtin` — a selected plugin transport (e.g. `worktree-panel`) sends
  the question to the panel's legacy `/api/approvals` page instead of the run's stream.
- `approvals.mode: manual` — `smart` judges many flagged commands safe and waves them through.
- `approvals.timeout` — how long the ask waits for you before it fails closed (silence means the
  command does not run). That is the **gateway's** clock, not the panel's: the panel only ever sees
  the ask appear and expire. Settings shows it and writes it, and the write is the one line under
  `approvals:` in `<HERMES_HOME>/config.yaml` — the gateway re-reads that file, so the next prompt
  uses the new window with no restart. A gateway on another machine keeps its own file, so the
  control is refused there instead of editing the wrong one.

#### The agent's own questions

An agent that stops to ask something ("which of these three summaries do you want?") uses Hermes'
`clarify` tool, and that is a **control on the run** exactly like an approval: the gateway parks the
turn and emits `clarify.request` carrying `prompt_id`, the question, the choices and `multi_select`.
The card renders it under the parked turn's console as a **light-purple box** — the approval's
placement, a different colour, and room for sentence-long answers: every choice is a full-width row
that wraps, the first one carries the tool's `recommended` mark, multi-select choices are ticked and
sent together, and the box under them takes a typed answer of your own (`Enter` sends). Answered, it
collapses to `✓ answered: <what you said>`; a question that was answered elsewhere, withdrawn with the
turn or timed out leaves `· question closed without an answer here`.

The question is a sentence, and a URL in it is a **link**. The card renders the question through
`linkifyText` (`public/core/dom-format.js`), so an `http(s)` URL arrives as the panel's own anchor -
underline-dotted, opened through `POST /api/open-url` in the OS browser rather than by navigating this
tab away from the board. A question that names a report can therefore be answered by opening it; there is
nothing to copy out of the card.

The wording rule is **one complete sentence naming the report and the decision wanted**. `lib/jobs.js`
carries it into every spawned worker's brief beside the `clarify` instruction, and the card is where it
shows: a question that needs two sentences is two questions, and one that names no decision is a progress
report.

Four pieces have to line up, and each one alone is a silent no-op:

- `platform_toolsets.api_server` must include `clarify` in `<HERMES_HOME>/config.yaml`. The stock
  `hermes-api-server` toolset deliberately drops interactive UI tools, so without this line a
  panel-spawned agent does not have `clarify` at all and its questions stay prose in the console:

  ```bash
  hermes config set platform_toolsets.api_server '["hermes-api-server","clarify"]'
  ```

  The gateway re-reads that file per run, so the next spawn has the tool; a running turn does not.
- **The gateway build must carry the Runs API half of the contract** — a clarify callback on an API
  run's agent and `POST /v1/runs/{run_id}/clarify` to answer the prompt. That is code, not
  configuration, and the line above cannot supply it. A build with the toolset line and without the
  route hands the model the tool and then refuses every call with the tool's own
  `Clarify tool is not available in this execution context.`, which reads like a permission problem
  and is a missing feature. Check the gateway you are pointed at:

  ```bash
  node tools/check-gateway-clarify.mjs --probe   # 0 = the route is there, 1 = it is not
  ```

  Until it is there the panel does not pretend: it records the refusal from the run's own stream,
  says so once on the card, and tells the agent to ask in prose at the end of its turn — which the
  `question` rule still escalates to you. See `docs/clarify-over-the-runs-api.md` for the code that
  decides it in each build.
- The panel answers through `POST /v1/runs/{run_id}/clarify` with the same fence as an approval —
  `{request_id, execution_generation, answer}` where `answer` is a string (a multi-select answer is a
  JSON array string, which the tool decodes). Both ids come from the run's `pending_controls[]`, not
  from the event; the panel re-reads and retries once on `invalid_params` / `stale_generation`.
- `POST /api/jobs/answer` on this panel is the one route the card posts to, so the gateway body is built
  and validated in one place.

The gateway also appends a messaging-only `Reply "skip" to skip this question.` line to the question;
the panel strips it, because a card has its own controls.

How the box looks is a browser preference, in Settings > Display: **Question tint** (five signal colours,
light purple by default — none of them the approval's amber, so the two parked states stay distinct;
`--q-*` variables on `:root`, one class per tint), **Question width** (0 = the console's own box, or a
pixel number that centres it under the console), **Question size** (11–18 px, clamped on entry),
**Compact answers** (tighter row padding and gaps) and **Typed answer box** (off hides the free-text row
for questions that have choices; an open-ended question always keeps it, and a multi-select question
keeps its Send button). The rows sit under a live sample — the real markup with the real classes, so the
preview is the setting.

By default the box is the console's box: the same 18 px inset the console wrapper carries (the `out-tab`
offset inside the turn's rail) and the same right edge, so it lines up with the output it follows. The
tool's `(Recommended)` suffix is drawn as a leading chip so it never floats away from the text.

A parked question also carries a purple countdown bar with a `~57m left` label. The gateway's
`clarify.request` names a timeout only for a local-viewer turn, so for an API run the panel measures the
window the gateway is configured with — `clarify.timeout`, else `agent.clarify_timeout`, else one hour,
and `0` means it waits indefinitely (then there is no bar). The deadline is counted from when the
question reached the panel, which is why the label says `~`; the bar brightens in its last eighth and
goes red reading `time is up` at zero. One page-wide 1 s ticker paints every countdown, so a repaint or a
board poll never drives it.

#### Credentials

A run executes inside the gateway process, so the provider key is whatever that gateway is configured
with; this panel never touches it. What the panel needs is the api_server bearer token, read from
`API_SERVER_KEY` in `$HERMES_HOME/.env` (or `apiServer.key` in `config.json`) and sent as
`Authorization: Bearer …`. It is never logged and never returned by any endpoint.

`HERMES_HOME` is only used to find the gateway's own files — `.env` for that token, and `config.yaml`
for the approval window — agent processes are not spawned from here any more.

### The assistant

**✧ Assistant** in the header opens a floating panel that can be dragged, resized and closed (position and
size are remembered; drag any edge or corner to resize; `Ctrl+Shift+A` toggles it, `Esc` closes it when the caret is in it). It is a window, not a
strip of content: `⤢` in its header maximizes it to the whole window, `⤡` puts the float back, double-clicking the
header toggles the two and `Esc` restores the float from fullscreen. Both shapes lay out the same way — header, tabs
and the card's own head are fixed rows, the transcript is the only scroller, and the composer is pinned at the foot,
so the box you type in is on screen at any panel height with the last message directly above it. A conversation
shorter than the panel starts at its foot instead of leaving empty panel under its last turn. It is two things:

- **A sentry** that runs in the panel's own process, on `settings.seconds` (default 5 s), over the same job
  summaries the cards are drawn from. It costs no tokens and it is always awake. Seventeen rules:
  `loop` (the same tool with the same input N times, read-only helpers held to a higher bar), `errorloop`
  (identical failing output), `quiet` (a running turn with no new output — a long build looks exactly like
  this, so it only journals by default), `approval` (parked longer than the threshold), `question` (a turn
  parked on the `clarify` tool, or ended on a question in prose), `noevidence` (an implementation-sounding
  turn that touched no file and left no deliverable), `collision` (two live turns in one tree), `context`
  (near the context ceiling), `watch`
  (a watch finished or missed its deadline), `repeat` (the same failure in consecutive turns of one thread — the
  failure is the call that produced it plus the failing line with its numbers masked, so "npm test, 3 failures" in
  three replies is one alert and a clean turn breaks the streak; a tool the gateway marks only in its result header
  — `↳ terminal · error` — counts too), `leftover` (a worker ended and its tree still holds modified or
  untracked files, and no live run holds that tree any more — read from the scanner's own row, never a second git
  pass; a tree a live run's cwd holds is that run's worktree, so a SPAWN IN into a just-finished tree edits files
  that are work in progress and raises nothing, which is the check standing rule 16 asks a reader to make by hand;
  commits that are not on main are the normal state of an agent's branch until you merge them, so they are named
  on the alert as context rather than being a trigger)
  and `child` (a delegated subagent that has written nothing for `childQuietSeconds` — the wording is "no
  activity for 6m", never "hung": a long tool call looks the same; read from the gateway's session store, and
  only for threads this board is showing), plus `settle` (a worker's run ended `done` and no watch covers its
  thread: the board's default notice, which carries the completion payload so the assistant can say whether that
  branch is ready to land. It never fires for the assistant's own turns, however many runs settle in one pass is
  one wake, and a thread with an open watch keeps the watch's single notice), plus `queuesweep` (a run that ended
  `done` was carrying a row of that assistant's own queue — the row is the fact this wake is about, and it used to
  be nobody's: a worker could finish under a row still reading `running`, or land a queued row's work under a row
  nobody closed, until a person read the tab. The wake is the same four checks every time — every running row
  against `/api/jobs`, every queued row against main, every parked row against the blocker it names, then start
  what can be started or say plainly that the queue is clean — because an unconstrained "mind the queue" wake
  becomes a vibe. One settle is one sweep, keyed on the settle's job id, and it rides the settle's own turn rather
  than opening a second run on a live thread. Its second trigger is the failsafe: every run of an assistant quiet
  for `queueIdleMinutes` (default 30, **0** disables the timer) while its queue still holds an open row. An open
  row is any row that is not `done` except a park whose hold is `manual`: a park that names no hold at all counts
  as needing a person, because nothing will ever release it, while only an explicit `manual` hold is the reader's
  own decision and stays out of the count. An
  assistant with **no** standing wake (`wakeEveryMinutes` 0 in its profile) gets the same look on that window even
  with the failsafe off, so a queue holding a queued row and nothing of its own running can never end up with no
  clock at all: a sweep used to be armed only by a settle, and a settle only fires when a run ENDS. That interval
  is written by the cadence control on that assistant's own **Settings** pane (`POST /api/assistant/profile`), so a
  role can hand an assistant its first number and the reader can still change or clear it afterwards. It is an
  event, so the hourly wake budget cannot drop it, and its clock is the rule's own disclosure under **Settings →
  Per-rule escalation**, beside the other watchdog bars), plus `exited` (a worker's run ended
  `failed` — the card's **EXITED** chip — and no newer run on its thread has taken the failure over. It is the
  failure's own rule, separate from `settle` so the two can be tuned apart, and it carries the same completion
  payload so the assistant can say what died and what to try next. It fires once per run after `exitedSeconds`
  (default 30 s), so a repair turn that starts first takes the failure over and wakes nobody; the threshold is the
  rule's own disclosure under **Settings → Per-rule escalation**, and `0` wakes on the transition), plus
  `interrupted` (a thread whose latest turn ended `interrupted` —
  a turn stopped without finishing, usually a panel restart; an interrupted turn a later turn has taken over is
  history and does not fire. It alerts rather than wakes by default, because one restart rewrites every running
  turn as interrupted at once and would spend the whole hourly wake budget in a single pass; raise it per rule
  under **Settings → Per-rule escalation** when a cut-off turn is worth the assistant's opinion), plus
  `spawnidle` (a spawn card has waited two minutes for a click — nothing has started, and the alert names the
  turn and the prompt) and `spawnlost` (a turn wrote a SPAWN line and neither a worker nor a card exists for it
  two minutes later — the charter's unexplained failure, now a journal line with the line's own words). Both
  ship at `alert`; raise either in Settings when a lost line is worth a wake. Every alert
  carries the evidence it was built from — counts,
  the repeated call, the failing line, the command being waited on — because "it looks stuck" is not
  actionable.
- **A real agent thread** (`panel-assistant`) rendered inside the panel by the panel's own card renderer:
  console, reply box, steering, usage, turns. It is not a second kind of chat. Its `input` carries a
  preamble the card does not show: its standing rules, its scratchpad notes, the watches and a tail of
  the board - one small message a turn, each row carrying its state token and a pointer at the turn that
  sent it, and no text for a row that has not moved. It runs on the gateway default until you pick a
  smaller model under **Settings → model**.

Its turns run in a directory of its own (`assistant.cwd`, default `assistant-cwd` beside the job store,
created on demand), not in a project checkout: the gateway refuses a run without an existing cwd, and a panel
whose `defaultCwd` pointed at a deleted checkout refused every turn with `cwd is not an existing directory`.
Set it under **Settings → working dir**; an unusable path is kept as written, logged, and the turn falls back
to a directory that exists rather than failing. That directory is what the panel ASKS for: a stock gateway
ignores the `cwd` a run body carries (no `cwd` handling in `gateway/platforms/api_server*.py`, and
`GET /v1/capabilities` does not advertise `run_cwd`), so the run's working directory is the gateway's own.
The combined `docs/hermes-runs-api-knobs.diff` does not change that on canonical runs: it advertises
`run_cwd`, but its binding lives in the legacy direct-worker factory those runs bypass. The proposal that
binds it is [docs/hermes-run-cwd.md](docs/hermes-run-cwd.md) — prepared for review, not installed.
Nothing the assistant does depends on it — it reads the board and starts workers, and a worker's own tree
comes from the `cd` line the spawn wrapper carries.

**Its name is its own.** Every assistant, #1 included, has a **Settings** sub-tab of its own tab, and the first
row there renames it: a box seeded with the current name, **Save name** and **Cancel**. The save writes the
`name` field on that assistant's RECORD (`assistants.json`, the store its role and rules live in) through the same
`POST /api/assistant/settings` the knobs use, and the tab label and the float's header repaint from the answer with
no reload. The id (`assistant-2`, `assistant-3`, ...) never changes, which is why a rename moves nothing else: the
queue path, the thread, the charter path and the state directory are all derived from it. The text is trimmed,
capped at 40 characters, and an empty or whitespace-only name is refused with a line rather than saved as a no-op;
two assistants may share a name, because the id is what tells them apart.

**The charter.** The rules and the scratchpad are short and clipped (each rule to 200 characters, and only
the last twelve ride along); the Hermes memory file has a character budget of its own. What neither holds is
the *reasoning* — why a convention exists, what was learned the hard way, what is still unanswered — so that
is what a compaction takes first. The **Charter** tab beside Scratchpad is that long tier: one markdown file,
`assistant-charter.md` beside `assistant.json` (override with `assistant.charterFile`), shown with its path,
its last-modified time and its size against the cap, in a box the reader can edit and save.

The panel injects the whole file into the assistant's input on every turn, exactly the way the standing rules
and the scratchpad are injected — and that is not a fallback, it is the mechanism. Hermes does have a native
project-context mechanism (an `AGENTS.md` chain from the git root down to a run's working directory, injected
into the system prompt), but it resolves that from the run's CONTEXT cwd, and the stock gateway does not take
a run body's `cwd` (above), so a file dropped in `assistant-cwd` is never read. The charter says so in its own
words, and the tab works either way.

A fresh panel seeds the file from what it already has: the standing rules in full (the tail of a long rule
exists nowhere else) and the scratchpad notes, under headings for the role, the hard guardrails, this repo's
git facts, the ownership splits, where things live, the open design questions and how to update the file. The
cap is **20,000 characters** and it is enforced rather than advisory: a save over it is refused with `413`
and the numbers in the message, and an appended entry prunes the OLDEST changelog entries first. The seed
leaves the last 1,200 characters free for that changelog — a seed filled to the cap would be a file nothing
could be added to, which is exactly what the live store produced before this was measured. There are two
writers — the reader's box (a `PUT /api/assistant/charter`, which carries the mtime it read so a save that
would silently overwrite a newer version is a `409` instead) and the assistant itself, which appends a dated
entry by ending a reply with a `CHARTER:` line. A standing rule being added or refined appends one
automatically, because a changed standing answer is exactly what the long tier is for.

**The Bridge tab.** The Matrix/Element bridge is the panel's one agent with no worktree and no queue: it
talks to the reader on their phone and files work into assistants' queues. Its tab sits beside Role and
Watchdog and has six sections, never a queue section of its own. **Connection** is the pid the OS confirms
alive, the PATH of `bridge.env` (the file is never opened, so its contents cannot reach the page), the room and
its sender rule, and the last successful send and receive. **Messages** is the newest ten each way, clipped and
capped in the store, with a failed send highlighted and its refusal named — never the room's transcript.
**Policy** is one markdown file the reader writes for tone, when the bridge may ping the phone, quiet hours and
which assistant to route to; it is stored beside the charter, served at `GET /api/matrix/policy`, and the
bridge fetches it on EVERY turn and appends the answer's `preamble` to the prompt it is about to run — no
cache across turns, so an edit is in force on the next message with no restart. The panel's text wins over the
`WTGUI_MATRIX_POLICY` environment default; a failed fetch puts `⚠ I could not read the panel policy this turn`
at the top of the reply instead of running silently on stale words. **Reminders** is the bridge's OWN list
(`matrix-reminders.json`, `GET`/`POST /api/matrix/reminders`) — not an assistant's watches: a reminder has no
thread and wakes nobody, and there is no task queue behind it, because work the bridge files belongs to an
assistant's queue. **Watches** is the assistants' list projected for reading only (`watchesReadOnly`, `readOnly`
on every row); the bridge may mention one on the phone and the route refuses any write to one. **Alerts** asks
the three questions that block a turn: is the bridge healthy, can the panel reach the gateway, and has a send
failed. The tab reads all six from `GET /api/matrix/status` in one answer.

**Answers are drafts.** A question alert that a standing rule covers arrives with the rule's answer
prefilled; one with no rule says so and leaves it to you. Nothing is posted into a worker's thread until you
press **Send reply**. The autonomy ladder (per panel, in the assistant's Settings tab):

| Autonomy | What it may send |
| --- | --- |
| `draft` (default) | nothing — every reply waits for a click |
| `auto-safe` | a reply the assistant itself wrote (a `TO` line); rule-derived drafts still wait |
| `auto` | any draft it has text for |

Per-rule escalation decides what happens when a rule fires: `log` (journal only) · `alert` (badge + list) ·
`wake` (also hands the assistant a digest; rate limited to `maxWakesPerHour`, coalesced while a turn runs) ·
`act` (wake, and let it send when autonomy allows). An approval is never answerable from the panel at any
setting — that boundary belongs to the gateway and the agent's own card.

A question a run is parked on is **not a reply**: the gateway is holding the turn open, so answering it is
a control call, not another message queued behind it. The alert carries the choices as buttons (ticks when
the tool takes several, because one click must not answer with only the first label), and **Send answer**
settles the prompt through the same endpoint the card's box uses. A standing rule that names exactly one
of the offered choices *is* the answer (`rule+choice`); a rule that names two is ambiguous and stays a
draft; at `auto` the assistant answers only the former, once per question. Answered on the card, withdrawn
with the turn or timed out, the alert closes itself. The same `question` rule still catches a turn that
merely *ended* on a question in prose, where a reply is the right shape.

`watch` ships at **wake**: a watch is the reader explicitly asking to be told, and an alert on its own is a notice
nobody reads. When a watch expires or its thread finishes, the assistant is woken with the watch, the deadline and
**the completion payload** — what the run actually produced, not just that it stopped: its own last words (or the
last forty lines of the transcript when it published none), its exit status in three words (`normal`, `failed`, or
`interrupted` when the panel's cap, a stop from the card or the gateway ended it — a killed run never reads `done`),
how long it ran, the branch and worktree it worked in, whether that tree holds commits over the commit the turn
started from, and the report a worker filed under `<repo>/.agentboard/settlers-reports/<thread>.md`. Rendered whole,
that is what a wake looks like:

    completion — wtgui-in-your-working-directory-ru-682d81 […], turn 1 ended normal
      exit: 0 (from the run's completed result)
      duration: 35s
      branch: wtgui/in-your-working-director-cdc050 · worktree: …/.worktrees/in-your-working-director-cdc050 ·
              left 1 commit not on 44a6a57c: 43bab99 feat: the payload worker's commit
      the worker's final message:
        PAYLOAD-SHOWCASE-OK
      report …/.agentboard/settlers-reports/wtgui-in-your-working-directory-ru-682d81.md:
        # Showcase report …

A tree that could not be read says so ("commits not measured") rather than reporting zero, and its notice is held
back one sentry pass until the measurement lands, so a reader never has to reopen the card to find out whether
there was anything to merge. Wakes fired by one sentry pass are collected for 150 ms and sent as one turn, so two
watches on the same worker are one answer, not two — and one finish is one wake however many rules notice it (a
watch closing and a turn cut off mid-flight are the same terminal result; the second alert is filed, journaled as
`wake-once`, not sent). A scratchpad written before this default changed is migrated once (file `version: 2`).

**A run that settles is news, even when nothing asked for it.** A clean completion used to change only its card: the
assistant woke on watches and on trouble — a restart, a loop, silence, a question — so a worker that ended `done`
and left a branch ready to land was the one thing on the board nobody was told about, and the work sat unlanded until
the reader happened to look. `settle` closes that: every run that ends `done` wakes the assistant once with the same
completion payload a watch carries — its `final` block is the worker's own last message, or the transcript tail when
it published none — so "is this branch ready to land" is answered from evidence instead of from the card's colour.
A run that ends `failed` is the separate `exited` rule, with the same payload and its own threshold: it waits
`exitedSeconds` (default 30 s) so a repair turn on the same thread can take the failure over first, and a card that
is already being repaired is never a wake. The four guardrails are the same for both, because that is a wake per
run: the assistant's own turns are marked `assistant: true` on the card and are never woken about (no self-loop); a
settled card is emitted again as its tree is measured and as a title lands, and one terminal key is one notice;
wakes fired in one 150 ms pass are one turn, so several runs ending together are one thought rather than four; and a
thread the reader has a watch on keeps the watch's notice, since that is the one they asked for. The notice is held
back while the run's tree is still being measured — the same 30 s ceiling a watch uses — because a notice that says
"commits not measured" cannot answer the question it exists for.

**Something supervises the supervisor.** The sentry cannot report its own clock stopping, so the server runs a
small watchdog outside it (every 10 s): a cleared timer is restarted, and a pass is run if the last one is older
than three intervals. The same call handles the assistant's own turn, which the sentry deliberately never looks at
— if it has produced no output for four quiet-windows (5 min minimum) it is stopped and the assistant is woken with
that fact, because `assistantLive()` would otherwise hold every future wake behind a hung turn. On boot the panel
also checks its own last turn: if the restart cut one in half (the boot reconcile settles it `interrupted`), it is
woken once to say where it got to; a turn the gateway still holds is re-attached instead and spends no resume, and
a clean restart costs nothing. **Settings → How it behaves** shows the clock, the last
pass and whether that boot resumed anything.

**It can create worktrees.** `assistant.spawn` (also in its Settings tab) has its own ladder, because cutting a
tree is a bigger act than writing a reply: `ask` (default) turns a SPAWN line into a card showing the project,
where the tree goes, the exact prompt and the model — nothing runs until you press **Create worktree & start**;
`auto` starts it at once; `off` means it may not propose one and is told to say so. A confirmed spawn goes through
the same gate as the New-agent card: the gateway probe, the unborn-HEAD refusal, `git worktree add -b wtgui/…`,
then the run. The worker gets the gateway default model (the assistant's small model is for triage, not for the
work), the card is tagged `↳ started by the assistant`, and the new thread is put on the watchlist automatically
so "spawned" later reads as "and here is how it ended".

**A spawn card nobody starts is the panel's own silence, so the panel checks it.** An `ask` card changes nothing:
no job, no thread, no row — and until now nothing looked at it again, so one could sit open for hours and the
assistant only found out when it was asked. Every card now carries a deadline (`SPAWN_WATCH_MS`, two minutes) and
one timer; when it passes, the panel looks in the job store for a run that belongs to that card — the run recorded
on it, the thread it names, or a worker standing in its tree (a card that would cut a tree is matched on the same
ask under that project's `.worktrees/`, never on a job in the project's own checkout) — and there are two answers:

- **a run exists** — the card is closed against it silently. A worker that exists is not news, and a warning about
  one that was never missing teaches the reader to ignore the badge;
- **none exists** — the card goes red in place (`NEVER STARTED`, its age, and the worktree path), the count lands
  on its **own** header badge (`⧗ N`, beside the alert badge and not inside the alert count: a card is the reader's
  pending act, not a notice), the Alerts pane puts it above everything with a banner, and `spawn-unstarted` is
  written to the journal — `digest()` carries it into the assistant's preamble the way `spawn-failed` already is,
  because a model reading an empty board otherwise says the work is queued.

The deadline lives on the card as well as in the timer, so a panel restart re-arms it instead of losing a card that
was seconds from being reported, and the sentry asks the same question on every pass — including with the sentry
switched off, because a card on the board is a promise the panel made. `spawnAutoStart` (off by default, in the
assistant's Settings tab) is the other half: with it on, the deadline starts the pending card through the same
`startSpawn` the button uses — **one** attempt, recorded before it is made, so a refusal (gateway down, unborn
HEAD) goes back to the reader as a red card rather than a second try. A card the reader discarded is never started
by either path.

**An unclicked card is a worker that has not started, and it used to be invisible.** A spawn card exists only as
an alert: no job, no row, no card, so the board drew nothing for it and the only sign was a number on the header
badge — inside an 80-deep Alerts list. Four cards created in one evening (19:54, 19:57, 19:58, 20:00) all sat
`open` while the reader concluded the agents had failed to spawn. So all three surfaces now say it:

- a **spawn strip** at the top of the board (`#spawn-strip`, above **New agent**): `N spawn cards waiting`, one
  row per card oldest-first, each with the prompt it would run, how long it has waited, a **Create worktree &
  start** button and **Open card** — the same POST the float's card makes, and nothing starts by itself;
- the header's badge gains a **separate spawn count** (`4 spawn`, amber and pulsing once the oldest card is past
  two minutes) beside the total-alert count, and the Alerts tab shows both counts;
- the float's Alerts tab draws **spawn cards first**, under their own heading, oldest waiting first.

Both halves are watched on a two-minute clock (`SPAWN_WATCH_MS`, `checkSpawns` in `lib/assistant.js`): a card
still open after it raises `spawnidle` — *"spawn card unclicked for 2m"*, naming the turn and the prompt — and a
turn's SPAWN line that produced no job and no card raises `spawnlost`. The debt is recorded **before** the line is
carried out and written to `assistant.json` at once (`spawnIntents`), so a restart mid-harvest cannot lose it; the
sentry also re-reads the prose of the assistant's own finished turns for a SPAWN line the harvest never saw (the
stream can deliver the last paragraph after the turn is marked harvested), and a line the debt list already shows
as settled is never reported twice. The digest handed to the assistant every turn carries the waiting cards and the
lost lines outright, so it cannot read an empty board as "queued".

Before a lost or still-owed line can be **replayed** — the next turn carrying it out again after a restart — its own
tree answers whether the brief already landed (`skipLandedReplays`, `lib/assistant/landed.js`). The rule is patch-id
(`git cherry`) and tree equality against the base branch, **never** "ahead by N": a branch whose commit was
cherry-picked has landed while still counting as one ahead, and a branch that never committed is zero ahead and has
not. A tree that is gone, a tree whose work is on main, or a branch whose PR reads MERGED all settle the debt as
`landed` — journalled `replay skipped: already landed` with the branch and the evidence — so nothing is started and
the next boot does not re-owe the line. A debt's tree is written as soon as the cut RESOLVES it, not only when a job
exists: a `SPAWN FROM … KIND turnover` line whose feature branch has to be asked about records the container tree on
the question itself (`spawnIntents[].tree`), so the pass cannot read a cut in flight as a treeless landing; a
`SPAWN FROM` debt that still names no tree is HELD by that pass, never settled `landed`. Answering such a question
with **Allow** cuts the container and starts the worker on it, whether the line named a queue row or none.

The assistant acts by writing plain lines in a reply, and every such line in it is read — wherever it sits among the paragraphs, not only the one the reply ends on:

    TO <thread>: the reply to that worker
    WATCH <thread>: what to watch for | 30        (minutes, optional)
    NOTE: something to remember
    CHARTER: a dated entry for the continuity file (one per changed standing answer or closed long task)
    RULE: a standing answer you are sure of
    SPAWN [<task id>] <project> | what the new worker should do
    SPAWN IN [<task id>] <directory, worktree directory name, or branch> | what the worker should do in that tree  (no new worktree)

**A SPAWN that leads with a queue id writes that row at the cut.** `SPAWN #12 <project> | …` and
`SPAWN IN #12 <tree> | …` (a bare `12` is read the same way) name the task the line is carrying out. The row is
checked before anything is cut — no such row, a row that is already done, a row in another assistant's queue, or a
parked row is refused out loud and no worker starts — and then written exactly once, at the moment the job exists:
`running`, with the worker's `thread`, the `worktree` it runs in, and `startedAt` (`linkTaskRun`,
`lib/assistant/queue.js`, called from `startSpawn`). That is the whole of the link an assistant used to have to make
with a follow-up `edit` + `state` pair, and the reason a live worker's row can no longer sit reading `queued` until
somebody notices. A line with no id cuts exactly as it always did and links nothing. The id also rides the SPAWN debt
(`spawnIntents[].taskId`), so a restart's replay asks the row whether it already names a run and re-links it instead
of cutting a second tree.

**Every command line is reconciled against what the panel actually did with it.** Each kind already journals its own
refusals — a busy thread, a TODO id that does not exist, a WATCH with no such thread, a RESTART with no key — so the
audit is not a second vocabulary: it counts. Every turn of the assistant's own gets one ledger
(`lib/assistant/audit.js`, persisted in `assistant.json`): the lines `parseActions` read per kind, the outcome each
one got as it was carried out (applied, or refused — with the journal line that says why), and a third count for lines
that begin with a known prefix and miss its grammar, which used to be dropped with no journal line at all
(`TO wtgui-x without a colon` is recorded as unparsed instead of vanishing). When parsed exceeds applied plus refused,
the sentry raises a red card naming the turn, the kind and the missing count, and writes `command-unactioned` to the
journal, which `digest()` carries beside `spawn-unstarted` — the board cannot show a line that did nothing, and a
model re-reading its own prose otherwise believes it acted. The parsed side comes from the turn's own lines, which
outlive the process in the job store, so a turn a restart cut in half is reconciled by the **next** pass instead of
being carried out by nobody. **Settings → command audit** is `off` (the default: nothing is read), `report` (the red
card and the journal line), or `enforce` (the same, and the lines nothing accounted for are carried out once on the
following pass — a line that already ran is never replayed).

**A SPAWN IN name that is out of date is resolved, not refused.** The panel renames a run's worktree
directory and its branch after the session title once, on the run that got the tree first (`renameWorktree` — the
slug is rebuilt from the title, the six-hex tag kept; every later run in that tree leaves the name alone, see
*What a worktree is called*), so a path the assistant wrote down when that worker finished, or one typed from an older
report, stops existing while the tree is standing one directory over. So an existing-tree spawn no longer
requires the path to BE a directory before it looks further (`lib/spawn-target.js`, used by both
`/api/assistant/spawn` and the New-agent card): the path as written first — absolute, or relative to the panel,
the project's own checkout and that project's `.worktrees/` — then `git worktree list --porcelain` for the
project, matched on the worktree directory name, the branch, the tag a rename keeps, or the slug cut from the
same prompt. A branch may be named in place of a path (`SPAWN IN wtgui/fix-the-thing-1a2b3c`), and a thread's
slug counts as the same signal when a caller knows the thread. Exactly one match is used — and the card says
which and why (`resolved to …` on the assistant's card, a `SPAWN IN … → … (matched …)` line on the run's own
card, and the same in the origin chip's tooltip) — several is a refusal that names every candidate, and none
keeps the refusal the panel always gave, word for word: `<path> does not exist or is not a directory`. A match
that is not a directory when it is read back refuses too: this resolves a name, it never "starts anyway", and the
409 guards that keep the panel's index honest (`already being read`, `already merging this worktree`, `already
has commits`, `already exists`) are untouched by it.

    RESTART gateway        (restart the Hermes gateway — queued until this turn has ended)
    RESTART panel          (restart this panel — queued until this turn has ended)
    RESTART panel force    (the same bounce on purpose, even when package.json names the version already served)
`RULE:` lets the assistant maintain its own standing answers while it watches — the case that prompted it was
"an interrupted agent gets exactly one continue". Such a rule is part of the normal rules list from then on, so
it can answer a question (or, at `auto`, pick a choice) on the strength of it; the Scratchpad marks it
**assistant**, and it is deletable there. A near-identical restatement refines the assistant's own earlier rule
instead of adding a second; the reader's rules are never merged or edited by it. The list is capped at 40, and a
41st `RULE:` line makes room by trimming the OLDEST rule the **assistant** wrote — never one of the reader's, so an
agent that keeps restating itself cannot erase the reader's answers. A list that is full of nothing but the
reader's rules has nothing of the assistant's own to trade, and the line is refused by name (journal:
`rule-skipped`) rather than dropping one of them.

**It can restart the thing that runs it.** `RESTART gateway` and `RESTART panel` map to `POST /api/restart`
and neither runs inside the turn that wrote it: that turn *is* a run inside the gateway, so the request is
queued and the action starts only once the assistant's thread has no turn running — a synchronous restart
would kill the very answer that asked for it. The request must carry a **reason** — an entry with no reason is the
one nothing on the board can explain later, and the next boot reads the interrupted turn as new work and asks for
the same restart again — so a missing or blank one is refused with a 400 before anything is queued, and a queued
wait can be withdrawn with `POST /api/restart/cancel` without bouncing the panel to do it. A plain `RESTART panel`
is also refused when the checkout's `package.json` names the version this process already serves, because that
bounce would put the same build back; `RESTART panel force | <why>` is the stated way past that guard for a
deliberate same-version bounce (a boot-timing proof, a health bounce), and the reason is required either way.
Nothing is stopped before
the provider key is verified in
`$HERMES_HOME/.env`: a gateway that comes up without one binds its port, answers `/health`, and then dies on
every run with `No LLM provider configured`. A refusal is journaled, not thrown at the model. Everything the
restart will interrupt is given ONE terminal status first — `interrupted`, with the restart recorded as what
ended it — so no card is left with neither a done nor an interrupted verdict. Once the new process answers it
is proved with **one real turn through the gateway, never with its port**, and only then is the assistant woken
once with the completion payload of everything the restart interrupted.

A turn is not proof that anything was restarted: the gateway that was already there answers it perfectly well.
So a restart is accepted only when `gateway_state.json` reports a **different pid** within 30 s of the command.
`hermes gateway restart` is a service-manager verb and the board's gateway is a foreground `gateway run`, so
the command can exit 0 having done nothing; when the pid does not move the panel stops the recorded pid and
starts the recorded argv itself (`python -m hermes_cli.main gateway run …`, detached, with `HERMES_HOME` set,
from the checkout the argv came from). If the pid still does not move, the restart is recorded as a **failure**
with the reason `the gateway process never changed`, in the journal and in `logs/gateway-restart.log` — a false
success there once had the board reporting a sixteen-hour-old gateway as freshly restarted.

A panel restart hands the port over: the outgoing process writes what was running into `restart.json` beside
the job store, spawns a detached helper (`lib/panel-restart.cjs`) that waits for the old pid to exit and only
then starts `server.js` (and writes `logs/server.pid`), and exits through the same path a signal uses. The
replacement reads that record, proves the gateway and fires the single wake. The SAME wake covers a restart the
panel did *not* ask for: if runs stop reporting while the panel is still up — the gateway was replaced and no
longer knows their run ids — each lost run is marked interrupted once and the assistant is told once, with the
same payload each time. A gateway restart is invisible from the outside (its port answers either way), which is
why the sweep asks the runs themselves and why the proof is a real turn.

Giving a card the interrupted verdict is not stopping its run. The run lives in the gateway, and one whose
client is gone keeps executing — holding a concurrency slot and a `session_turn_lease` nobody will release:
nine of them once filled every slot until the gateway was bounced by hand. So every interrupt path also POSTs
`/v1/runs/<id>/stop`, taking **404 and 409 as already gone**, journalling each attempt and its answer and never
letting a failed stop hold up the verdict. The same ask is made once at boot for any run the panel inherited
that was issued to an **earlier gateway identity** (a run id belongs to one process's memory), after the boot
reconcile has had its chance to re-attach the runs the current gateway still holds — those are live work and
are never stopped.
Each finished turn is harvested exactly once (keyed by turn id, persisted): a turn's title landing or a panel
restart re-emits the same job, and re-reading its lines would otherwise start a second worker.

**Every action in that turn stands on its own.** The lines are read from the WHOLE reply (`turnProse`), because
the run stream opens a text line per paragraph: reading only the last one carried out whatever the turn ended on
and dropped everything above it with no job, no alert and no journal line (live, 2026-10-24: a SPAWN and a TO
vanished for hours while the NOTE under them applied). Each line is then carried out inside its own try — a
rejected promise and a synchronous throw are both caught — and a line that could not be carried out is journaled
with the line and the reason (`spawn-failed`, `send-failed`, `watch-failed`, `rule-failed`, `note-failed`,
`draft-skipped`, `watch-skipped`, `spawn-skipped`, `rule-skipped`). One failure never stops the others, and
`observe` never throws into the job store, so the panel keeps seeing the jobs that follow.

**The scratchpad** is one JSON file beside the job store (`assistantFile`, default
`logs/assistant.json`): `settings`, `notes` (freeform, read every turn), `rules` (standing answers),
`watches`, persisted `alerts` (so a restart does not shout twice), the spawn debt (`spawnIntents` — every SPAWN
line and whether it became a card, a job or nothing) and a capped `journal`. It is written
through a temp file + rename, and a second panel instance with its own `jobsFile` keeps its own.
The panel's **Scratchpad** tab edits the notes and rules; **Watches** adds and removes watches; **Alerts**
dismisses one, hands it to the assistant, or opens the agent. A watch with a deadline carries a live countdown
(`29:48 left`, repainted once a second in place rather than by re-rendering the pane) and a bar that empties as the
deadline approaches — the last fifth turns amber, then red, and past zero it reads `overdue` in the same place.
Watches without a deadline, and finished ones, say so instead.

## Config (`config.json`)

| Key | Default | Meaning |
| --- | --- | --- |
| `port` | 7331 | HTTP port. A panel refuses to start on a port something already answers on, checked on loopback (and on `host` when that is an address of its own) before it reads or writes anything: on Windows a second server bound to `127.0.0.1` beside one bound to `0.0.0.0` gets no `EADDRINUSE` and silently takes the board's loopback traffic. The refusal names the address and exits 1; a predecessor still letting go of the port (a restart) is waited for first — `PANEL_PORT_WAIT_MS`, an environment variable, default 5000 (`lib/port-guard.js`) |
| `scanRoots` | `["C:/ProjectDevelopment"]` | directories scanned for git repos; every repo found becomes a monitored project |
| `host` | `127.0.0.1` | bind address, and loopback is the **shipped default** (`config.example.json`, pinned by `test/example-config-host.test.js`). The panel serves reads with **no token**: `/api/state`, `/api/stream` and the static board answer anyone who can reach the port, and the board carries job prompts, filesystem paths, costs and the queue. So any bind other than loopback exposes the whole board to whoever can reach the port, and `0.0.0.0` makes it reachable from the LAN or a tailnet. A reader who wants remote access sets `host` deliberately, and sets `PANEL_TOKEN` in the same breath, because off-loopback writes are refused without it and a write can spawn a process or change a file |
| `PANEL_TOKEN` | *(unset)* | **an environment variable, not a config key.** The shared secret for writes from **other** machines; loopback is never challenged, so a local browser needs nothing. With it missing (or empty) every off-machine write is refused — the door closes, it does not open. With one, a remote browser authenticates once by opening `http://<host>:7331/?token=…` (the client remembers it and sends `x-panel-token` from then on). Reads — `/api/state`, `/api/stream`, the static files — stay open to anyone who can reach the port, so keep it on a LAN or a tailnet and never a public network |
| `token` | — | *ignored.* A leftover `token` key in `config.json` is logged and then disregarded: the token is `PANEL_TOKEN` from the environment, and a secret written into a settings file sits in plain text in every copy of that file. Use `PANEL_TOKEN` |
| `defaultCwd` | most recently active project | fallback target for a spawned agent when no project is chosen |
| `hermesBin` | auto | explicit path to the hermes executable; used by the `hermes worktree` audits behind `/api/cleanup` (agent runs do not spawn it) |
| `apiServer` | `{"url":"http://127.0.0.1:8642"}` | `url` of the gateway's api_server, and optionally `key` (else `API_SERVER_KEY` from `$HERMES_HOME/.env`) |
| `matrix` | `{}` | the Gateway tab's Matrix bridge: `scriptPath`, `pythonPath`, `roomId` and `autoStart` (default `true`), and **nothing else** — those four are also the save route's whole whitelist. The bridge's credentials live in `bridge.env` beside the script and the panel never reads that file — `credentialsPresent` only asks whether it exists. Start spawns the script with that interpreter as a detached child, appends its stdout+stderr to `matrix-bridge.log` and records the pid in `matrix-bridge.pid` (both in the data directory). Liveness is the OS's answer about that pid, so a record a crash left behind reads as stopped and never blocks a start. With `autoStart` on, the bridge is spawned once during server boot when `bridge.env` and a room are both present and no live pid exists; a boot spawn that fails is reported as `boot.error` on the Gateway tab, never only in the log. An empty `roomId` is "no room set": Start and `--self-test` refuse loudly rather than launching the bridge into nothing. The assistant float's **Bridge** tab draws the same state, plus `envPath` (the PATH only) and the room's sender rule |
| `matrixPolicyFile` | `logs/matrix-policy.md` | the Bridge tab's policy: the reader's own words for tone, when the bridge may ping the phone, quiet hours and which assistant to route to. One markdown file in the panel's state folder, never beside the bridge script and never `bridge.env`. The effective text is **panel text > `WTGUI_MATRIX_POLICY` (an environment default) > the shipped template**; a save replaces the whole file and carries the mtime it read, so a write made in between is a `409`. Served at `GET /api/matrix/policy` with the `preamble` the bridge appends, fetched fresh on every turn |
| `matrixRemindersFile` | `logs/matrix-reminders.json` | the bridge's OWN reminder list — distinct from an assistant's watches (no thread, no state, no wake) and from the job store (the bridge keeps no task queue). `{version, reminders:[{id, kind:"bridge-reminder", text, due, createdAt, doneAt}]}`, written whole by `POST /api/matrix/reminders` and read by the bridge per turn at `GET /api/matrix/reminders`, whose answer also carries the assistants' watches as a read-only projection |
| `jobMaxRuntimeSeconds` | 3600 | hard cap on a spawned job |
| `assistantFile` | `logs/assistant.json` | the assistant's scratchpad: settings, notes, standing rules, watches, alerts and journal |
| `assistant` | `{}` | starting knobs for the assistant: `enabled`, `autonomy` (`draft`/`auto-safe`/`auto`), `spawn` (`off`/`ask`/`auto`), `spawnAutoStart` (boolean, default off — start a spawn card once when its two-minute check finds no run), `model`, `cwd` (its own working directory — created if missing; default `assistant-cwd` beside the job store), `seconds`, `repeatLimit`, `quietSeconds`, `approvalSeconds`, `contextPercent`, `maxWakesPerHour`, `rearmSeconds`, `rules:{id: log\|alert\|wake\|act}`. The panel writes changes back to `assistantFile`, so this is the first-run default |
| `dockMode` | `docked` | how the assistant's pane is drawn — ONE choice for the whole panel: `docked` (the rail beside the board) or `floating` (a window over it, at the size and place the reader last left it). Written back by `POST /api/settings/general` (Settings → General → **Assistant pane**) and applied at once, with no reload. It is **not** a per-assistant field: **absent** means the panel has never chosen, and the first page load adopts the retired per-assistant `dock` from the settings file of the assistant the panel is showing, writes it here and deletes every per-assistant copy — where two assistants disagreed, the one on screen was kept |
| `looks` | absent | the panel's FOUR LOOKS, saved for the whole board rather than for one browser: `projectHues` (project name -> hue in degrees; Ctrl+click a project's title row sets one, Ctrl+Shift+click drops it), `termSize` (the console's px size, one of 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 18), `termWeight` (`300`/`400`/`500`/`600`/`700`) and `conRowSpace` (the console's line-height multiplier, 1.2 to 2.4). These were localStorage-only, which is per ORIGIN: 0.0.0.0, localhost and 127.0.0.1 are three stores, so opening the board from another address lost every colour and put the console back at 11.5px. Written by `POST /api/settings/looks`, carried in every snapshot as `settings.looks` (`lib/looks.js`). **Absent is the signal**: a page that reads `looks: null` has no record to paint and posts its own browser's values ONCE with `adopt: true`; the route stores them only while the record is still absent, so the reader's colours survive the move off localStorage and two browsers opening an empty panel end on one record instead of overwriting each other. After the first write this file is the source of truth and localStorage is only a fast-paint cache (`public/core/looks.js`) |
| `liveSeconds` | 5 | how often liveness evidence is re-read for every row (no git) |
| `worktreeSeconds` / `dormantSeconds` | 5 / 30 | active-row / dormant-row git scan cadence |
| `slowSeconds` | 60 | project meta, discovery, and expensive per-row fields |
| `tierDays` / `tierBuckets` / `tierCheckSeconds` | 7 / 60 / 60 | the two-tier gate (`lib/tiers.js`). A repository whose last commit is older than `tierDays` stops being polled: no row scan, no full pass, no fetch. It gets one signal read per rotation of `tierBuckets` slices of `tierCheckSeconds` - the newest mtime anywhere in the worktree (heavy directories pruned) plus `.git/index`, `.git/HEAD`, `.git/logs/HEAD`, `packed-refs` and `refs/heads` - staggered by a hash of its path, so a tick checks one slice. A changed mtime - or the reader opening the project (`POST /api/project/open`) - promotes it for one full discovery probe and one read of its rows; the probe re-derives the tier, so a repo still past the window goes back on the gate with a fresh baseline. Same setting is reported as `settings.tierDays` and drives the All/7d button, which only filters on `project.tier` |
| `collapseAfterSeconds` | 30 | how long a parent the reader folded — a folder, a project, a worktree row or a fixed card — has to stay folded before every card under it is minimized too. The cards go into the remembered fold set (`wm.collapsedJobs`), so opening the parent again draws them minimized and a reload keeps them that way; the timer is the parent's own, so opening it early cancels the clock and folding it again restarts it. Opening a parent never un-minimizes a card. `0` turns the cascade off. Written back by `POST /api/settings/collapse-after` (Settings → Board → **Collapse cascade**) |
| `fetchSeconds` | 600 | how often remotes are fetched |
| `refreshSeconds` | 30 | client resync interval |
| `liveMinutes` | 5 | how recent activity counts as live |
| `collapseAfterSeconds` | 30 | how long a parent — a project, a worktree row, a folder root or a fixed folder — may stay **collapsed** before every card under it is written into the persisted collapsed set (`wm.collapsedJobs`), so the next expand renders its descendants minimized. The clock is per parent and starts when that parent folds; expanding it again cancels the clock and writes nothing. Expanding a parent never clears a child's own fold. `0` disables the cascade. Written back by `POST /api/settings/collapse-after` (Settings → Board → **Collapse children after**) |
| `chartTopCount` | 10 | how many of a project's worktrees its chart draws on first paint. The top rows are the first N of one total order — **last activity newest first, then by name** — never the order the scan returned them in: activity is the newest of the row's last commit, its last edited file, the last moment the panel saw it alive and any event received about its agents. Nothing is lost: the arrow at the bottom of that project's chart (visible while the pointer is over it) lists the rest in that same order and its label carries the count (`show 15 more`), and the project's worktree capsule ends its own tooltip with how many are held back (`4 worktrees below the top 10 - newest activity first, then by name`), so a collapsed chart cannot under-report its trees without saying so on the capsule that already carries the count. `0` draws every tree. Written back by `POST /api/settings/chart-top` (Settings → **Top worktrees per chart**). The retired `hideOlderThanDays` is ignored — not read as `0` — and the settings sentence names it |
| `threads` | 4 (capped) | scan worker threads |
| `logging` | `{"level":"info","stallWarnMs":1000,"slowRequestMs":1000}` | the levels and the two "the page stopped answering" thresholds. `level` is one of `trace`/`debug`/`info`/`warn`/`error` — incrementing tiers, one shared switch for the whole process (`lib/log.js`); `WAG_LOG_LEVEL` from the environment wins over the file for a one-off session. INFO lines keep the legacy `HH:MM:SS message` shape and every other level tags itself (`HH:MM:SS warn …`), so existing line readers (e.g. `tools/measure-slow-panel.mjs`) keep working. A request slower than `slowRequestMs`, and any event-loop stall at or above `stallWarnMs`, each get one `warn` line naming the route or the scan pass that was running; `GET /api/diagnostics` reports the rolling worst stalls, the recent slow requests and the page-stream counters. An unreadable value falls back to the default — never to 0, so a typo cannot switch the instrument off |
| `discovery.worktreeSource` | `git` | `git` probes each repo (6-7 calls, ~0.8s, the default) or `hermes` runs `hermes worktree list --json` (5.5-7.2s per repo, measured on Windows). `hermes` additionally reports per-tree `locked`/`missing` and a per-branch keep/reap verdict; it is opt-in because discovery sweeps every repo on `slowSeconds`. Either way `/api/cleanup?project=NAME` gives the full audit for one repo on demand |
| `pushPermissions` | `{repos:{}}` | the two four-way push controls, PER REMOTE REPOSITORY. `pushPermissions.repos["<key>"]` is `{newBranches, existingBranches, force}` for `git.sefl.com/IT`, `git.sefl.com/SA`, `github/JLRoper`, `other` (any other remote) or `none` (no remote at all); a value is `allow-all`, `allow-name-gate`, `always-ask` (the default) or `never`. A section with `force: true` makes its two values win for every project in it — except `never`, which is absolute. Migration, ON READ and without rewriting the file: a legacy `remoteBranchPolicy: "deny"` reads as never, `"allow"` (or `allowPushWithoutAsking: true`) as allow-all, `"local-only"` (or nothing) as always-ask. Written back by `POST /api/settings/push-repo` (Settings → **Repo**) |
| `projects[].pushNewBranches` / `pushExistingBranches` | inherits the repository | one project's own pair, which wins over its repository's defaults unless that repository's force-override is on. The two selects on the project card write them through `POST /api/settings/push-project`; the guard the panel installs in that project's trees reads the resolved pair, so the card and the hook cannot disagree. Live report: `settings.pushPermissions.projects` in `/api/config` and every snapshot |
| `projects[].remoteBranchPolicy` / `projects[].allowPushWithoutAsking` | — | RETIRED: read only to migrate an older file into the pair above (deny → never, allow / switch on → allow-all, local-only → always-ask). Nothing writes them any more |
| `projects[].landingRules` | unset (none) | the reader's own landing pattern for ONE project, as free text (2000 characters): one turnover branch with worker branches rolled back into it locally, or one `wtgui/*` branch landed with `gh pr merge --rebase --admin`. It rides the brief of EVERY worker that project starts (cut, reply or existing-tree spawn) as a `LANDING RULES FOR <project>` paragraph under the LANDING line, and the board assistant reads every project's rules in its standing text beside its rules, so it writes briefs that fit. The project is resolved by the run's `project` name, else by the tree it works in (a reply hands over a directory, not a name). A project without the key carries no paragraph at all. `lib/project-landing-rules.js` owns it - not `lib/project-rules.js`, which is the `projects[].rules` store the board's rules bar draws. Seeded for two patterns in `config.example.json`; a Settings editor is not shipped yet |
| `remoteWriteSeconds` | 300 | how long a parked remote-write question waits before it is denied — the box's countdown and the guard's own poll window |
| `pushGuardFile` | `logs/push-guard.json` | the panel's record of which worktrees carry the pre-push guard, when it went in, and the policy it was written with (git holds the hooks path itself) |
| `branchParentsFile` | `logs/branch-parents.json` | which branch each tree was CUT FROM, recorded at the `git worktree add` and keyed on the tree's six-hex tag so a rename does not lose it. It is what lets a run's brief name its real parent branch (`git worktree add -b` records no such thing) |
| `providerProfilesFile` | `logs/provider-profiles.json` | the Gateway tab's saved (URL, key) pairs, written by `POST /api/settings/provider/profiles` and applied by `POST /api/settings/provider/apply`. **State, never a committed file**, because it holds API keys: it lives in the panel's data directory (`~/.wag/state` by default), which no checkout and no pull request can reach. A key is never sent back to the page — a list row carries only whether one is set and its last four — and deleting a profile removes its key with the record |
| `cloneOwner` | `JLRoper` | RETIRED: `/api/clone` no longer reads it. The folder **+** box sends the chosen host id and the URL is built from that host record's `clone.ssh` in `hosts.json` / `hosts.seed.json`; a bare name takes the record's own `coordinates.owner` (github) or `coordinates.projectKey` (Bitbucket). See `docs/hosts.md` |
| `projects[]` | — | `name`, `path`, `remote`, `mainBranch`, optionally `remoteUrl` (what classifies the project into a repository section) and `pushNewBranches` / `pushExistingBranches` (the branch and PR links are not configured here: they come from the project's host record — `docs/hosts.md`). A row the panel WRITES for a project the file does not name yet is `name` plus the push pair only: discovery merges the row onto the repository it scanned by name, so the path is the scan's fact, and a path written here would be the path of the machine that wrote the file — in the reader's own config, which travels |
| `projects[].turnoverBranch` / `projects[].turnoverBranches` | unset (none) | the branch(es) that are this project's FEATURE CONTAINERS. A turnover branch is where one feature's work is collected: the panel cuts its tree (the container) from the project's base, cuts research and implementation trees from IT, and merges an implementation's work back into it locally - so a child of an unpublished turnover branch never reaches the shared remote. The modern shape is `turnoverBranches: [{ branch, key }]`, one entry per task or initiative key; the old single `turnoverBranch` is read as one entry. Reading is forgiving and writing is strict (`lib/project-turnover.js`); the settings row and `POST /api/project-turnover` write it. `config.example.json` ships it for `optym-integration-multi` and `python-ruleset` (the latter with `remoteBranchPolicy: "local-only"`, the legacy key the guard still reads as always-ask) |
| `projects[].turnoverPolicy` | `ask` | what a NEW turnover branch costs, when a cut needs one: `free` cuts it at once, `ask` parks the creation on the permission card, `one-per-feature` does the same AND reuses the branch already filed under the same task or initiative key (a second branch for one key is refused by name). A SPAWN's auto-cut that asks PARKS ITS QUEUE ROW on the record it raised, naming the id and the card, and the answer resumes that row: Allow cuts the container and the child and starts the worker, Deny or an expiry returns the row to `queued` with the reason. Read forgivingly (an unreadable value is `ask`) and written by `POST /api/project-turnover` |
| `projects[].baseBranches` | unset (the project's single `<remote>/<mainBranch>`) | the project's long-lived base branches, one `{ "branch": "dev", "env": "dev" }` per environment, for a repository that has no single main: fleet-kafka keeps `dev`, `qa`, `uat` and `prod` long-lived, so the one-base rule read every row `NO BASE REF`. The scan resolves ONE base per row — the tree's recorded parent branch first, then the environment carried by the tree's branch or folder name, then the single base as the fallback (`lib/base-branches.js`) — and the verdict, ahead and behind are counted against it. The chart draws the resolved base beside the branch. A row whose own base is missing reads `NO BASE REF` alone; its siblings keep theirs. Read forgivingly: a plain list of names and an `{ "env": "branch" }` object are accepted too |
| `agentCleanup` | `true` | whether an **agent** may take a worktree off this disk by itself once the work has landed — its `RELEASE` line, or a check agent's `LANDED: YES`. It is a VETO above every project: `on` leaves each project's own `releaseWorktrees` grant deciding (so it never opens a delete by itself), `off` closes every project at once — no prompt carries the `RELEASE` paragraph, a request that arrives is refused on the row, and a `LANDED: YES` is a line in the console with nothing deleted. The reader's own **✕** is not affected. Written back by `POST /api/settings/cleanup` (Settings → Board → **Agents clean up**), so it survives a restart and applies to every browser. Measured the other way round: `on` is the default because every install behaved that way before the row existed |
| `projects[].releaseWorktrees` | unset (off) | the **project's** own grant for the same act, strictly `true`: a string `"true"`, a `1` or a missing key all leave the door closed, because a delete permission that is assumed is not one. With it (and `agentCleanup`) on, the panel still refuses unless the tree is clean, the branch's PR reads MERGED, nothing on the branch is missing from that merge commit, and no run is still holding it — or, for a tree that never had a PR, unless the branch is 0 commits ahead of `origin/main`. Live report: `settings.releaseProjects` in `/api/config` and `/api/health` names the projects that carry it |

## Endpoints

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/health`, `/api/config`, `/api/stats` | settings / scheduler / pool |
| GET | `/api/diagnostics` | the panel's own health in one read: `logLevel`, `activity`, `loopLag` (worst delays and the most recently active pass), `syncPhases` (bounded recent measured synchronous work), recent slow requests, stream counters, and memory. The activity label names overlapping work, not necessarily the cause of a stall. |
| GET | `/api/build` | the build this process is serving: `{version, bootedAt, computedAt, uptimeSeconds, files}` — a short hash over `index.html`, every script/stylesheet it loads and everything under `public/core`, plus the per-file sha256. The shell's asset URLs carry `version`; the page polls this to learn the panel restarted (or that `public/` was edited under it) |
| GET | `/api/state` | full snapshot (projects, worktrees, jobs, spawn info) |
| GET | `/api/cleanup?project=NAME[&fresh=1]` | on-demand `hermes worktree list --json` audit for one repo: trees, external trees (`locked`/`missing`), per-branch keep/reap verdict + reason. ~6s, cached 10 min |
| GET/POST | `/api/hosts` · `/api/hosts/propose` · `/api/hosts/mapping` | where a project's branches and PRs live. GET: the merged mapping (`hosts` records, the file pair, warnings, and each project's `view`). POST `propose` `{project}`: read that project's own remote and return the mapping it implies — writes nothing. POST `mapping` `{project, host, coordinates}`: write ONE project into `logs/hosts.json`, leaving every other record alone. Tokens, precedence and the landing doctrine: `docs/hosts.md` |
| GET/POST | `/api/approvals`, `/api/approvals/answer`, `/api/approvals/<id>` | human side of the Hermes approval-transport contract: list pending requests, answer one (`{id, choice}` within the request's `allowed_choices`), poll one request's status. Requests expire to `deny` |
| GET | `/api/settings/matrix` | the Gateway tab's Matrix bridge: `running`, the live `pid` (or the `stalePid` a dead record names), `scriptPath` / `pythonPath` / `roomId` / `autoStart`, `credentialsPresent` (a boolean — the credentials file is never read), what the boot spawn did (`boot`), the last `--self-test` and the log's last 40 lines |
| POST | `/api/settings/matrix` | save the four editable settings — `scriptPath`, `pythonPath`, `roomId`, `autoStart`, and nothing else (a body carrying a password writes none of it). Writes only those keys into `config.json`'s `matrix` block and answers with the GET shape |
| POST | `/api/settings/matrix/start` · `/api/settings/matrix/stop` · `/api/settings/matrix/test` | start the bridge detached (`409` while a live pid exists, `400` when no room is set), stop the process tree (a success, with a sentence, when nothing is running), or run the bridge's own `--self-test` and return its `{ok, output, exitCode}` (which fails loudly with no room) |
| GET | `/api/matrix/status` | the Bridge tab's ONE read: `{at, bridge, element, policy, reminders, gateway}`. `bridge` is the same state `/api/settings/matrix` serves plus `envPath` (the PATH of bridge.env, never a value from it) and `senderAllowList` (the one room the bridge obeys); `element` carries the recent inbound and outbound messages, the send failures and the last-successful timestamps; `policy` is the effective policy; `reminders` is the bridge's own list plus the read-only watches projection; `gateway` is a FRESH `jobs.probe()` so the reachability row cannot be a stale snapshot |
| GET/POST | `/api/matrix/policy` | the policy the bridge turn carries. GET: `{text, source, saved, path, mtime, mtimeIso, chars, panelChars, cap, envVar, envPresent, preamble}` where `source` is `panel`/`env`/`template`, the text is the effective one (panel text wins over `WTGUI_MATRIX_POLICY`), and `preamble` is what the bridge appends verbatim. POST `{text, expectMtime?}` replaces the panel's copy whole; **413** over the 12,000-character cap, **409** when the file moved since `expectMtime` was read |
| GET/POST | `/api/matrix/reminders` | the bridge's OWN reminder list — distinct from an assistant's watches. GET: `{reminders, counts:{total, open, done, cap}, watches, watchesReadOnly:true, watchesNote, preamble, path, mtime}`; every `watches[]` row carries `readOnly:true` and no thread/state of a reminder bleeds the other way. POST adds (`{text, due?}`), completes or reopens (`{id, done}`), re-words (`{id, text, due}`) or deletes (`{id, remove:true}`) and answers with the whole list; **413** at the 200-reminder cap, **404** for an id the file no longer holds, **400** for any other body — including any body naming a watch field (`watches`, `watch`, `watchId`, `watchState`, `assistantId`), which is refused before the file is touched |
| POST | `/api/clone` | clone a GitHub repo over ssh into one configured scan root: `{root, name}` where `root` must equal a `scanRoots` entry and `name` is `repo` or `owner/repo`. Refuses anything else (no paths, no URLs), and a destination that already exists. Responds when git finishes; discovery picks the repo up on the next pass |
| POST | `/api/project/new` | create a NEW local git project in one configured scan root: `{root, name}` where `root` must equal a `scanRoots` entry and `name` is ONE path segment (no `owner/`, no separators, no leading dot). Initialises the folder on `main` and makes one commit (`README.md`) so HEAD and `main` both exist — an unborn HEAD scans as `NO BASE REF` and refuses every spawn. Then refreshes discovery and broadcasts a snapshot, so the project lands on the board with no reload. **400** for a root or a name it cannot accept, **409** when the folder already exists |
| POST | `/api/project/open` | the reader opened a project section: `{project}`. A RECENT project answers `promoting:false` (the scan cadence already reads it); an OLD one is re-probed and read once in the background (`promoting:true`) and the page repaints from the SSE row frames. **404** for a name the board does not watch. Sent by `toggleProject()` and for sections restored open at boot |
| GET | `/api/jobs` | job list plus `transport` (gateway URL, reachability, `capabilities`: runs/events/steer/stop/approval/runCwd/runBudget/maxTurns) |
| GET | `/api/stream` | SSE: `snapshot`, `row`, `project`, `drop`, `job`, `jobline`, `jobs`, `approval`, `approval-answered`, `remote-write`, `remote-write-answered`, `settings`, `heartbeat` |
| POST | `/api/agents/preview` | returns the exact run request that would be sent (`{transport, request, blocked}`), without sending it |
| POST | `/api/agents` | start a run (`{prompt, cwd?, project?, model?, budget?, maxTurns?, existing?}`); `{dryRun:true}` returns the request instead. **503** when the gateway's api_server is unreachable or unkeyed |
| POST | `/api/agents/reply` | `{thread, text}` → another turn on the same `session_id` |
| POST | `/api/worktree/rename` | `{project, path, name, by?, how?}` → rename one worktree: the branch always (`wtgui/<slug>-<tag>`, the six-hex tag kept), the directory when nothing holds it open. Writes down who named it and when (`logs/tree-names.json`), which is what stops the automatic rename for good. **400** for the project's own checkout, **404** for a path that is not a row, **409** when an agent is running in the tree or the target directory exists |
| POST | `/api/worktree/child` | `{project, path, name?, kind?: "research"\|"implementation", parent?, turnoverKey?, landing?}` → cut a **child worktree** from a row's branch: `git worktree add -b wtgui/<slug>-<tag> .worktrees/<slug>-<tag> <parent>` in the project's checkout, the cut recorded as `parentSource: "cut"` with the parent's tip at the moment of the cut, the name settled in `logs/tree-names.json`, and the new row boarded at once. The KIND is research or implementation by the brief - a child of a turnover branch is never turnover - and `parent` may name the row's branch, the project's turnover branch or its main parent. An **implementation asked for with a main parent** first cuts (or reuses) the feature's turnover tree under `projects[].turnoverPolicy`, then cuts the child from it: **200** with `{kind, parent, container}`, or **202** `{asked: true, id, branch}` when the policy asks - answer that id on `/api/approvals/answer` and the resume cuts both trees. A research tree may stand beside main. Starts nothing and pushes nothing. **404** for an unknown project/row, **409** for the project's own checkout, a detached HEAD, a branch git does not have, a parent that is none of the three, or a name already taken. `docs/child-worktrees-and-rollups.md` |
| GET | `/api/branch-kinds` | `?project=&parent=&key=` → `{kinds, choices, parents}`: the two kinds a CUT may be and their labels, plus the parent options for that row - the feature's turnover branch first and preselected, main offered as the top-level alternative, or the row's own branch alone when it is a turnover branch or a nested parent. The cut dialog reads it; `lib/branch-kind.js` owns the vocabulary |
| POST | `/api/worktree/rollup` | `{project, path, parent?, confirm}` → merge that child into the branch it was cut from, **inside the parent's own worktree**: `git merge --ff-only`, else `git merge --no-edit`, aborted and reported on a conflict. Serialised per parent branch. Answers `{ok, method: "ff"\|"merge", parentWorktree, childBranch, sha}`. **428** without `confirm` (the preview), **409** for a main/production/guessed parent, a parent with no worktree, a dirty or mis-checked-out parent tree, or a merge that conflicted |
| POST | `/api/jobs/steer` | `{id, text}` → `POST /v1/runs/{id}/steer`; read at the agent's next tool boundary. 409 when the turn already crossed it |
| POST | `/api/jobs/approve` | `{id, choice, requestId?}` → `POST /v1/runs/{id}/approval`; `choice` must be one the host offered |
| GET/POST | `/api/settings/approvals` | the gateway's `approvals.timeout`. GET reports the value, whether `config.yaml` sets it, the file's path, and whether this panel may change it. POST `{timeoutSeconds}` rewrites only that line under `approvals:` in `<HERMES_HOME>/config.yaml` — comments, indentation and line endings untouched — and re-reads the file before writing, refusing if it does not say what was asked. **400** outside 15–86400, **409** when the gateway is not on this machine |
| GET | `/api/sessions?path=` | the Hermes sessions the scheduler attributes to one worktree row: `{id, title, matched, lastActivityAt, onBoard}`. The same answer the row's "idle session" claim comes from |
| POST | `/api/sessions/revive` | `{sessionId, path}` → a job record for a session the board has no card for (the run itself lives in the gateway; a reply continues it). **404** when the store does not attribute that session to that row, **409** when it already has a card |
| GET/POST | `/api/settings/sessions` | the CLI's session-list length: GET reports `sessions.list_limit`, the store's real size (sessions, messages, by source) and whether the local CLI patch that reads the key is installed; POST `{listLimit}` rewrites that one line in `config.yaml`. **400** outside 1–500 |
| GET | `/api/settings/skills` | the Skills tab's whole answer, read-only: `{checkedAt, home, configPath, sources[], skills[], duplicates[], gateway{}, counts}`. `sources` is one entry per place skills are absorbed from, in the order the tree gives them — the profile's own `skills/`, then any JUNCTIONED folder as a source of its own (`isLink`, `target`), then `skills.create_dir`, `skills.external_dirs`, and a project's `.hermes/skills` / `.agents/skills` when that root is in `skills.trusted_project_dirs` — each with `status` (`ok`/`missing`/`error`/`ignored`) and the `reason` when it cannot answer. `skills` is one row per `SKILL.md` with `{name, description, category, source, path, realPath, isLink, served}`, deduped by realpath so a junctioned tree is never listed twice. `gateway` is the merged `GET /v1/skills` answer: `served` is true/false per row when it answers, `null` (unverified) with the gateway's own `reason` when it does not, and a name it serves that no root carries becomes a row with `source: "gateway"` and `path: null` |
| GET | `/api/models` | the model menu: `{defaultModel, provider, count, fetchedAt, staleDays, providers:[{id,label,models,pricing}], pricingAt, pricingAge, pricingSource, pricingSnapshotAt, pricedCount, ratedCount, ratedFromSnapshot}` — the provider list Hermes itself fetched, grouped, with the configured default first in its group. Falls back to the shipped catalogue when no provider was ever picked. `pricing` is the ONE price table, per provider: model id → `{input, output, average?, coding?, rating?, ratingSource?, variable?}` — in/out USD per 1M tokens (the gateway's own strings) plus a 0-10 rating, absent rather than zero when nothing has priced or scored that model. It is composed by `lib/model-prices.js` from the panel's cache over the committed `data/openrouter-model-prices.json`, so both model fields and a card's readout quote the same numbers |
| GET | `/api/assistant` | the sentry's whole state: settings, rule definitions, alerts, watches, notes, journal, wake counter and the current board tail (built read-only: the request appends nothing) |
| POST | `/api/assistant/say` | `{text}` → one turn on the assistant's own thread (`panel-assistant`), with the scratchpad and one board-tail message attached to the input. **409** while its previous turn is still running |
| GET | `/api/assistant/digest?assistantId=` | that assistant's digest transcript, oldest first: every message a turn was handed, with its size and cap |
| GET | `/api/assistant/read?pointer=<assistant>/<thread>/<turn>` | the READ TOOL behind a row's pointer: that sending turn's `finalMessage` and its last few tool calls. It answers the turn the pointer names, never the newest one on the thread; **404** for a turn the store does not hold, or one whose thread is not the pointer's |
| POST | `/api/assistant/settings` | `{autonomy, model, seconds, repeatLimit, quietSeconds, approvalSeconds, contextPercent, maxWakesPerHour, spawnAutoStart, rules:{id: escalation}}` — applied immediately, saved in the scratchpad |
| POST | `/api/assistant/alert` | `{id, action:"dismiss"\|"ask"}` — `ask` wakes the assistant with that alert's digest |
| POST | `/api/assistant/answer` | `{thread, text, alertId?}` — post a reply into a worker's thread from the panel (the only route that does it on your behalf) |
| POST | `/api/assistant/answer-question` | `{id, answer}` — settle a question a run is parked on (the `clarify` control), from a choice button or a typed answer; `answer` is a string, or an **array** for a multi-select question. Not a reply: a reply would queue behind the held turn |
| POST | `/api/assistant/spawn` | `{id}` confirms a spawn card the assistant proposed, or `{project\|target, prompt, existing?}` does the same without a card: cut a worktree in that project (or run in an existing directory) and start a worker. Same refusals as `/api/agents` — gateway unreachable **400**, unborn HEAD **400** |
| POST | `/api/assistant/watch` · `/api/assistant/watch/remove` | add `{thread, title, doneWhen?, minutes?}` / remove `{id}` |
| POST | `/api/assistant/rule` · `/api/assistant/rule/remove` | add `{text}` / remove `{id}` — the assistant's standing answers |
| POST | `/api/assistant/notes` | `{text}` — the freeform scratchpad, read on every turn |
| POST | `/api/assistant/check` | run one sentry pass now (used by the page after a change, and by probes instead of waiting for the clock) |
| POST | `/api/jobs/cancel` | `{id}` → `POST /v1/runs/{id}/stop` (cooperative interrupt) |
| POST | `/api/jobs/clear` | drop finished jobs from the list |
| GET/POST | `/api/restart` | restart the gateway or this panel. GET reports the queue, the last action, the provider-key preflight (`$HERMES_HOME/.env`, or the `model.api_key` line of `config.yaml`) and where `restart.json` is written; POST `{target:"gateway"\|"panel", reason, waitFor?}` **queues** the action and answers **202** at once. `reason` is **required** — an unreasoned entry is the one that re-harvests itself forever, so a missing or blank one is a **400** before anything is queued. It runs when `waitFor` (default `panel-assistant`) has no turn running, gives every interrupted run one `interrupted` status, proves the new process with one real turn and wakes the assistant once with the payloads. **400** for another target, **409** when one is already queued/running or when no provider key is present |
| POST | `/api/restart/cancel` | `{id}` — withdraw a **waiting** restart before it runs, page-gated like the POST above. Answers **200** with the queue that remains, **404** when the id is not one this panel is holding, **409** when that restart is already running. The loop reads the withdrawal on every poll, so a wait that is dropped cannot fire when the turn it was waiting for ends |
| POST | `/api/refresh` `/api/fetch` `/api/reload` | force a fast pass / fetch remotes / re-read config |
| POST | `/api/settings/cleanup` | `{agentCleanup:boolean}` → whether an agent may take its own worktree off this disk once the work has landed (`config.json`'s `agentCleanup`). A VETO: `false` closes every project at once, `true` leaves each project's own `releaseWorktrees` grant deciding. A body that names no boolean writes OFF. Rewrites only that key, answers with the settings the page then redraws from, and broadcasts them to every open board |
| POST | `/api/settings/collapse-after` | `{seconds}` → how long a parent may stay collapsed before its descendant cards are written into the persisted collapsed set (`config.json`'s `collapseAfterSeconds`; `0` disables it). Answers with the number it stored — an unreadable or negative body falls back to 30 and anything above 3600 is clamped. Rewrites only that key and broadcasts the settings the page then redraws from |
| POST | `/api/settings/chart-top` | `{count}` → how many of a project's worktrees its chart draws before the arrow lists the rest (`config.json`'s `chartTopCount`; `0` draws every tree). Rewrites only that key, answers with the settings the page then redraws from, and broadcasts the new snapshot to every open board |
| POST | `/api/settings/looks` | `{projectHues?, termSize?, termWeight?, conRowSpace?, adopt?}` → the panel's four LOOKS (`config.json`'s `looks`): the project theme colours, the console's size and weight, and the console's row spacing. A partial body saves those fields only, and every field is validated by name before anything is written (a size or weight the picker does not offer, a spacing outside 1.2-2.4, a hue that is not a number is a 400 and the file keeps its last record). `adopt: true` is the page's ONE-TIME ADOPTION: it writes only while the record is absent and otherwise answers `adopted: false` with the record that exists, so a stale cache can never overwrite the panel's colours. Answers with the stored `looks` and the settings every tab repaints from |
| GET | `/api/remote-write/state` | the remote-write policy, what is parked on the permission box, which trees have a standing grant, and `guards` (which worktrees carry the pre-push hook, and where) |
| POST | `/api/remote-write/request` | **the guard asking.** `{worktree, branch, remote, refs, remoteUrl}` → `{allowed:true}` (the setting allows it, the tree was started to land, or a grant stands), `{refused:true}` (`deny` — no question is offered), or `{id, deadline}` — a question parked on the box. Local-only by nature: the hook runs on this machine, so it needs no token |
| GET | `/api/remote-write/status?id=` | what a parked hook long-polls: `pending`, or `answered` with the choice. A request nobody answered reads `deny` once its window closes |
| POST | `/api/remote-write/answer` | `{id, choice}` from the panel's permission box — `once` / `session` / `always` (which **writes the setting**) / `deny`. A granted panel-side write (a parked merge) is resumed by the same call |
| POST | `/api/remote-write/guard` | `{action:"install"\|"remove", path?, project?}` → put the pre-push guard in one worktree, a project's worktrees, or (with neither) every local-only tree on the board. Idempotent; the automatic path is the panel's own worktree creation |
| POST | `/api/settings/push-repo` | `{repo, kind?:"new"\|"existing", value?, force?}` → write that repository's defaults and/or its force-override, push the resolved pair into every installed guard's own copy, and broadcast `settings`. **400** for a repo key or a value outside the model |
| POST | `/api/settings/push-project` | `{project, kind:"new"\|"existing", value}` → write one project's own control. **400** for a value or kind outside the model, **404** for an unknown project, **409** while a repository force-override owns that project |

## Roadmap

- **Stage 1 (done):** agents as gateway runs — worktree per agent, live event stream, steering,
  approvals on the card, threads as `session_id`.
- **Next:** worktree reclamation for `wtgui/*` trees (nothing removes them now), per-run `skills`
  once the Runs API carries them, and a `worktree` field so the panel can name the branch.
- **Later:** durable queue — `hermes kanban create --workspace worktree` + `dispatch`, with review
  handoffs (`request-review` / `request-changes`) surfaced in the panel.

## Troubleshooting

- **The board stops updating (the connection chip goes yellow)** — the page is its SSE stream, so read
  `GET /api/diagnostics` first. A pass named by `loopLag.lastStall` was active when the stall was detected,
  but is not necessarily its cause. `syncPhases.recent` names synchronous phases actually measured above
  250 ms; `slowRequests.recent` names the routes the page actually waited on;
  `stream` shows whether the tab let go (`lastDisconnectAt` fresh) or was still attached (`clients: 1`)
  while nothing moved — the two point at different halves of the machine. The panel writes a `warn`
  line per stall and per slow request as they happen (`server.out.log`), so the episode's evidence is
  already on disk when you look.
- **`503 the Hermes gateway API is not usable at http://127.0.0.1:8642`** — the gateway is down, or
  `API_SERVER_KEY` is missing from `$HERMES_HOME/.env`. Start it with `hermes gateway restart`; the
  chip in the New-agent header tells you which of the two it is.
- **The agent works in the gateway's directory instead of its worktree** — the gateway has no working
  per-run `cwd` for canonical runs. Stock Hermes ignores the field, and the combined
  `docs/hermes-runs-api-knobs.diff` binds it only in the legacy direct-worker factory. The chip says
  `gateway ignores per-run cwd` when `run_cwd` is absent; [docs/hermes-run-cwd.md](docs/hermes-run-cwd.md)
  is the proposal that binds it on the canonical path.
- **A tool result in the console is cut short** — the run stream carries a *preview* of each tool
  result, not all of it. The gateway caps it at **500 chars** by default (`preview[:497] + "..."`, cut
  mid-line); `HERMES_RUN_PREVIEW_CHARS` on the gateway process raises it — `0` = full — and a running
  gateway needs a restart for that to take effect. The console unwraps the JSON envelope, prints the
  text, and ends with `… result truncated by the gateway` when it was cut. Nothing is lost: the whole
  result is stored verbatim in `state.db` (`messages.content`, `role='tool'`) and `lib/tool-results.js`
  already reads it back. Measured numbers, the exact lines, and the CLI spawn path's own separate
  5,000-char cap (`HERMES_STREAM_TOOL_CAP`): [docs/tool-output-truncation.md](docs/tool-output-truncation.md),
  re-measurable with `node tools/measure-tool-output-cap.mjs`.
- **A flagged command runs without asking** — check `approvals.mode` (`smart` waves many through)
  and `security.approval.transport` (must be `builtin` for runs).
- **No stats row above a reply box, or an agent writing outside its worktree** — two different causes:
  `gateway/platforms/*.py` is the stock file again (`hermes update` replaces them). Check the running
  gateway, not the source: `curl -s -H "Authorization: Bearer $API_SERVER_KEY"
  http://127.0.0.1:8642/v1/capabilities | grep run_cwd` — absent means the process has no local patch,
  so `cwd` / `max_turns` / `run_budget` are silently ignored and no `run.usage` is ever emitted.
  Re-apply `docs/hermes-runs-api-knobs.diff` and restart the gateway. That patch does not bind `cwd` on
  canonical runs — it advertises `run_cwd` and binds it only in the legacy factory — so the cwd half is
  [docs/hermes-run-cwd.md](docs/hermes-run-cwd.md).
- **`fatal: cannot change to ...: No such file or directory`** — native git can't take MSYS
  `/c/...` paths; use `C:/...`.
- **A restart is refused: `no provider key in <HERMES_HOME>/.env`** — that is the preflight, not a failure of the
  route. A gateway started without a provider key binds its port, answers `/health`, and then every run it
  dispatches dies with `No LLM provider configured`. Write the key where the gateway loads it —
  `hermes config set OPENROUTER_API_KEY <key>` puts it in `$HERMES_HOME/.env` — and ask again. `GET /api/restart`
  reports the same check, plus the queue and the last action, so a refused request is visible without reading a log.
- **Port already in use** — `stop-background.cmd`, or `netstat -ano | grep 7331` and kill the PID.
- **`ssh -T git@github.com` authenticates, but `git fetch` / `git pull` fails with `Host key
  verification failed`** — git runs the ssh it bundles, and that ssh resolves `~` from `HOME` (falling
  back to the Windows home variables), while Windows' own ssh resolves it from `%USERPROFILE%`. On a
  machine with a redirected home folder the two disagree, and git's ssh reads a `.ssh` with no
  `known_hosts`, no config and no keys. `npm run doctor` names the ssh git will use and the file it
  reads; the short fix is to run git — and start the panel — in a shell with `HOME` pointed at the
  profile (`set HOME=%USERPROFILE%` in cmd, `$env:HOME=$env:USERPROFILE` in PowerShell), or to pin it for
  every command: `git config --global core.sshCommand "ssh -o UserKnownHostsFile=<profile-path>/.ssh/known_hosts"`
  (add `-o IdentityFile=…` when the key is not under that `.ssh` either).
