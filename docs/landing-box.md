# The landing box: fifteen minutes, then the mechanical repair

A landing is a command, not an investigation. Measured on this board: a mechanical landing pushed at minute 4 and
merged at minute 21, while two failures were still re-verifying at minute 55. So a landing that has not pushed by
minute 15 is flagged on its card, and the flag names the repair instead of leaving the reader to work out what a
stuck landing needs.

This page is the long version of the landing rule in `AGENTS.md`. It is written for the agent doing the landing and
for the reader watching the card.

## What counts as a landing run

The panel starts a landing from a row's UNMERGED chip: the run's prompt begins `MERGING into <BASE>` and its card
carries that label (`lib/merge-prompt.js`, the merge route in `server.js`). A run whose brief carries an explicit
landing command counts too: `land:one`, `land:pr`, `npm run land`, `node tools/land-one.mjs`.

A generic worker brief is NOT a landing, even though every worker brief carries a LANDING paragraph. A feature that
is legitimately still building at minute 15 has not failed to land; it has not started landing. The box would teach
everyone to ignore the chip if it accused that run.

## The box

`lib/watchdog.js` `landingBoxOf(job, now)` answers one question: is this live landing IDLE past its box without
evidence that it pushed? The box is the gate the brief declares:

| the brief | the box |
|---|---|
| a mechanical landing (`land:one`, `land:pr`, the panel's merge prompt) - it runs no tests | **15 minutes** |
| a brief that names `npm run test:full` (or the full suite) as a gate it will run | **45 minutes** |
| a brief that names `npm run test:changed` as a gate it will run | **45 minutes** |

The gate is read from a positive command, never from a mention. The panel's merge prompt names `test:changed` and
`test:full` in its FORBIDDEN and refusal paragraphs ("FORBIDDEN during the landing ... test:changed", "never run it
from a landing"), and it stays a fifteen-minute landing: a line that forbids the gate declares nothing.

A tool call in flight is NOT an idle landing. `lib/jobs.js` records every start in `inflight` and clears it on the
completion, so while one is out the run is inside the call - the gate, a build, the push itself - and the box
answers null. The card's silence there is the call's, not the landing's.

The evidence that a landing pushed is a tool call the run actually made:

- `git push` (the branch and its tag)
- `gh pr create` (the branch was pushed to open it)
- `npm run land:one`, `npm run land:pr`, `node tools/land-one.mjs`, `node tools/land-pr.mjs`

A mention of the word push in prose is not evidence. A `grep` for `land:one` is not evidence. A push that FAILED is
not evidence either: the call is recorded when it starts and `pushedAt` is set only when it completes without an
error, so a refused push leaves the landing in the box. The answer lives on the job, so it survives the tool-timing
cap and a restart.

A run held for a gateway slot (`waiting`, the 429 cap) is not judged: that hold is the gateway's, not the landing's.
A settled run is not judged at all.

## What the reader sees

Past its box, an idle job summary carries `landingBox` and the card draws a chip beside the stuck-turn chip:

    landing 16m · re-issue with land:one

The chip's tooltip carries the whole sentence, including the box that was judged, why it is that long, and the
repair the box names on the card:

> this landing is 46m in and idle - no tool call is out - and it has not pushed (the box is 45 minutes: the brief
> declares test:full). Cancel this run and re-issue it mechanically with land:one - one command fetches, bumps above
> main, pushes the branch and its tag in one push, opens one PR and lands it, and runs no tests

The chip is only ever drawn for a genuinely idle landing, and `boxMinutes` is the box that landing was judged
against, so a 45-minute gate landing does not read as a 15-minute one. The repair is the deliverable: a chip that
only says "late" makes the reader diagnose what the panel already knows.

## What the watchdog does not do

It does not cancel, stop, steer or re-issue the run. The per-run knobs that would let the panel kill a run are a
gateway patch this board cannot assume, so the kill stays the manager's: cancel the run, then re-issue the landing
mechanically with `land:one`. A watchdog that acted on its own would be a second landing racing the first over the
same branch.

The flag is emitted by `Jobs.sweepLandingBoxes()` on the panel's existing 15s clock, once when it appears and once
when it clears (a push arrived), so a quiet landing is not repainted every 15 seconds.

## Local-only landings are exempt

A tree whose brief says merge `LOCALLY` and do not push has nothing to push, so the box does not apply. The
exemption is read from the brief's own words (`remote: none`, `LOCALLY ... do not push`, the local-only LANDING
paragraph), never assumed from a project setting. Without it the box would tell the reader to re-issue a landing
the brief forbids.

## Proving it

`test/watchdog.test.js` is the row's own proof, in two fixtures and then the four cases row #825 named:

1. the panel's merge prompt at 3 minutes, no push: `landingBoxOf` answers null and the card draws no chip;
2. the same job at 16 minutes: the flag is `landing-unpushed`, `minutes` is 16, `boxMinutes` is 15, and the repair
   sentence names `cancel ... land:one`;
3. an IDLE landing at 16 minutes is flagged, `gate` null and `idle` true;
4. a test call in flight at 20 minutes is not flagged - and the same record with the call finished is, so the answer
   is the call's and not the clock's;
5. a full-suite landing at 20 minutes (and at 44) is not flagged, and its box is 45 with `gate: "test:full"`;
6. a mechanical landing at 16 minutes still flags at fifteen.

The file also pins the false positives that would make the box noise: a generic worker brief, a local-only merge
prompt, a settled run, a 429 hold, the merge prompt's FORBIDDEN paragraph (which names both gate commands and must
declare neither), and a call that merely greps for `land:one`. Run it with:

    node --test test/watchdog.test.js

## The docs gate

`tools/docs-shape-scan.mjs` now judges `AGENTS.md` beside `docs/` on its default run, and its npm scripts pass both
roots. The agent-facing doc and this page are the pair a worker can read; a provider-filter shape in either one is a
gate failure rather than something the next landing discovers:

    npm run docs:shapes:check

A hit the baseline explains is INHERITED and does not fail the gate; a hit it does not explain is new, and only the new
ones fail. The per-file line says `justified N (inherited)`, one summary line names `tools/docs-shape-baseline.json` and
how many hits in how many files it covers, and a run that is red prints each inherited hit beside the new ones with the
reason it stays, so a landing that adds one violation reads one new hit rather than the standing set plus one. Each
entry justifies exactly one hit on one line, so an extra run beside a baselined one is still new. `--inherited` prints
those reasons on a green run too. An entry whose line no longer holds its shape is reported stale and is a pruning note,
never a red gate: the exception cannot outlive the text it describes.

The baseline is where a hit that cannot be scrubbed without deleting what the file says is stated, with its reason -
a vendored bundle, a hash-asserted render, a report page whose measurement IS the number. It is not a way to make a red
gate quiet: a raw epoch where a human date belongs is a page to fix, not an entry to add.
