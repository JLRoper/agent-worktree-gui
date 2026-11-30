# Landing note - the landing box (1.203.0)

## What landed

A 15-minute landing box, owned by `lib/watchdog.js` and drawn on the run's card:

- `lib/watchdog.js` (new) - `LANDING_BOX_MINUTES` (15), `LANDING_REPAIR`, `isLandingPrompt`, `isLocalOnlyBrief`,
  `isPushCall`, `hasPushed`, `minutesSinceStart`, `landingBoxOf`. The box applies to the panel's merge runs
  (`MERGING into <BASE>`, `lib/merge-prompt.js`) and to a run whose brief carries an explicit landing command
  (`land:one`, `land:pr`, `npm run land`, `node tools/land-one.mjs`); a generic worker brief is not a landing.
- `lib/jobs.js` - `summary()` now carries `landingBox: landingBoxOf(j)`; `noteToolStart` records `pushedAt` on the
  first push call; `sweepLandingBoxes()` flags on the panel's existing 15s clock, emitting once when the flag
  appears and once when it clears.
- `server.js` - the 15s sweep chain calls `jobs.sweepLandingBoxes()` and journals the runs it flagged.
- `public/board/conversation.js` - `landingBoxChipHtml` draws `landing 16m · re-issue with land:one` on the card
  head, with the full repair sentence in its title; `public/blocks.css` gives it the amber watched chip.
- `docs/landing-box.md` - the standing page: what counts as a landing, what pushed means, the chip, the local-only
  exemption, and how to prove it.
- `tools/docs-shape-scan.mjs`, `package.json` - the scan's default run and its npm scripts now judge `AGENTS.md`
  beside `docs/`, so the agent-facing doc pair is one gate.

## The decision, and its mechanism

A landing is a command, not an investigation: the row that produced the branch already ran its gate, and the
measured landings are a push at minute 4 merged at minute 21, against failures still re-verifying at minute 55.
The box therefore judges two facts the run's own record carries rather than reading intent:

1. **Is it a landing?** the merge prompt's `MERGING into` opener or label, an explicit landing command, or a brief
   that orders push plus a pull request. Every worker brief carries a LANDING paragraph, so a bare `merge` or `PR`
   would flag a feature still building at minute 15; the predicate is the narrower one and `test/watchdog.test.js`
   pins that false positive.
2. **Has it pushed?** a tool call that ran `git push`, `gh pr create`, or one of the landing commands and completed
   without an error. A word in prose is not evidence, a `grep` for `land:one` is not evidence, and a refused push is
   not evidence: the call is recorded when it starts and `pushedAt` is set only on a clean completion, so a landing
   whose push failed stays in the box. The answer lives on the job, so it survives the 200-entry tool-timing cap and
   a restart.

The repair is named on the card, not implied: `cancel this run and re-issue it mechanically with land:one - one
command fetches, bumps above main, pushes the branch and its tag in one push, opens one PR and lands it, and runs no
tests`. Nothing in this change cancels, stops, steers or re-issues a run: the per-run knobs that would let the
panel kill one are a gateway patch this board cannot assume, so the kill stays the manager's and the flag is the
deliverable.

A local-only landing is exempt: `remote: none`, `LOCALLY ... do not push`, the local-only LANDING paragraph. Without
that exemption the box would tell the reader to re-issue a landing the brief forbids, and this tree's own brief
(`merge into the parent LOCALLY and do not push`) is the case that proves it.

## The gate and what it asserted

`test/watchdog.test.js`, 17 tests, all passing. The row's own fixtures:

- the panel's merge prompt at **3 minutes**, no push -> `landingBoxOf` answers null and the chip is empty;
- the same job at **16 minutes** -> `{state: "landing-unpushed", minutes: 16, boxMinutes: 15, repair: ...}`, and the
  chip reads `landing 16m · re-issue with land:one` with `Cancel this run and re-issue it mechanically with
  land:one` in its title.

The same file pins the boundary (14 draws nothing, 15 flags), the push evidence (`git push`, `gh pr create`,
`npm run land:one`), the durable `pushedAt`, a refused push staying in the box, the completion gate that sets
`pushedAt` only on a clean push, the plain-word false positive, a generic worker brief, a local-only merge prompt,
this tree's own scoped local brief, a settled run, a 429 `waiting` hold, a record with no clock, and the sweep
emitting once per appear and once per clear.

Focused run beside the new file, all passing:

```
node --test test/watchdog.test.js test/stuck-turn-chip.test.js test/stuck-turn-reaper.test.js \
  test/docs-shape-scan.test.js test/pipeline-chip.test.js test/steerable.test.js
tests 62 | pass 62 | fail 0
```

The docs gate, with the new page and `AGENTS.md` in the same run:

```
npm run docs:shapes:check
scanned 514 files (511 judged, 3 not judged as generated data): 6 with hits, 64 hits total (64 justified, 0 new, 0 stale)
```

## Version and release record

The change is a new capability that breaks nothing, so the bump is **minor**: `1.202.26` -> `1.203.0`, tag
`v1.203.0` at the commit that declares it, above a fresh read of `origin/main` (`1.202.26`, no `v1.203.*` tag). The
bump runs with `--no-claim`: the tag is not pushed, because this tree lands locally.

## Landing shape

This tree's LANDING line names the turnover branch `20261129_1637_TASK-773_row-773-read-its-full-de` as the
destination, local only, with no push and no pull request: the reader decides when that branch lands. The branch is
merged into that parent locally and the merge commit is the report; no remote branch, no PR, no tag push.

## Known limits

- The flag is judged from the run's own tool-call record. A run that pushes through a command this module does not
  name (a script that pushes under an alias) would still be flagged after minute 15; the repair stays correct,
  the diagnosis would be early. The set is one line in `lib/watchdog.js` and easy to extend.
- `docs/agents.md` could not be created: the agent host treats a file with that basename as a protected
  agent-instruction file and refused the write without the reader's consent. The standing page is
  `docs/landing-box.md`, `AGENTS.md` itself is unchanged, and the docs gate now judges `AGENTS.md` beside `docs/`
  so the pair cannot drift silently.
- The kill is not automatic by design. A panel that could stop a run would need the per-run knobs patch; until
  then the manager cancels and re-issues, and the card names that repair.
