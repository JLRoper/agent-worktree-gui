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

`lib/watchdog.js` `landingBoxOf(job, now)` answers one question: is this live landing past `LANDING_BOX_MINUTES`
(15) without evidence that it pushed? The evidence is a tool call the run actually made:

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

At minute 15 the job summary carries `landingBox` and the card draws a chip beside the stuck-turn chip:

    landing 16m · re-issue with land:one

The chip's tooltip carries the whole sentence, including the repair that the box names on the card:

> cancel this run and re-issue it mechanically with land:one - one command fetches, bumps above main, pushes the
> branch and its tag in one push, opens one PR and lands it, and runs no tests

The repair is the deliverable. A chip that only says "late" makes the reader diagnose what the panel already knows.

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

`test/watchdog.test.js` is the row's own proof, in two fixtures:

1. the panel's merge prompt at 3 minutes, no push: `landingBoxOf` answers null and the card draws no chip;
2. the same job at 16 minutes: the flag is `landing-unpushed`, `minutes` is 16, `boxMinutes` is 15, and the repair
   sentence names `cancel ... land:one`.

The file also pins the false positives that would make the box noise: a generic worker brief, a local-only merge
prompt, a settled run, a 429 hold, and a call that merely greps for `land:one`. Run it with:

    node --test test/watchdog.test.js

## The docs gate

`tools/docs-shape-scan.mjs` now judges `AGENTS.md` beside `docs/` on its default run, and its npm scripts pass both
roots. The agent-facing doc and this page are the pair a worker can read; a provider-filter shape in either one is a
gate failure rather than something the next landing discovers:

    npm run docs:shapes:check
