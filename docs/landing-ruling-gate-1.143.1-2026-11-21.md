# Landing: the collision ruling gate re-opens the card a press closed (1.143.1)

`tools/verify-collisions.mjs` failed its ruling press, and had failed it on `origin/main` as well: 23 of 25 checks,
with the card's ruling control gone by the time the step looked for it. The follow-up row named the cause as the
repaint removing the card while the chip store still said it was open. That is not what happens. Measured on the tip
this note lands, the remover is the gate's own press.

## What the gate does, in order

1. H steps into the pair and the card opens (`public/app.js:13735`; the store entry at `13746`, the popup at
   `13748`), the ruling press takes the caret.
2. The screenshot block then presses the other row open: `hotOpenPath` clicks `tr.row` for a row that is not
   expanded yet.
3. That press is outside the open card, and a press outside the open card is the reader leaving it
   (`public/board-scaffold.js:2676`): every popup is closed and `setRowChipOpen(..., false)` forgets it in
   `wm.openRowChips` (`2680-2683`).
4. The ruling step then queries `[data-collision-rule=...]` and finds nothing, because the card, the control and the
   store entry all went with that press.

## The measurement, on the branch

One fixture, one panel, one browser, reading the popup, its anchor and `wm.openRowChips` after each step:

| step | popups | anchor connected | store entries | ruling presses |
| --- | --- | --- | --- | --- |
| after H | 1 | yes | 1 | 2 |
| after `renderAll()` | 1 | yes | 1 | 2 |
| after `placeRow()` (a scan's per-row paint) | 1 | yes | 1 | 2 |
| after a press on the other row | 0 | - | 0 | 0 |

The repaint paths keep an open card because `paintRowChipPops` is called on both of them, not only from a function
nobody calls: `public/render-projects.js:414` (inside `refreshChips`, which every row paint ends with) and
`public/render-projects.js:1790` (the end of `renderProjectRows`). `public/board-scaffold.js:2612` re-anchors the
popup onto the row's new chip and repaints its body only when the record moved. A card whose anchor leaves the page
for good is removed by the scroll/resize re-measure (`public/board-scaffold.js:2719`), and the store is only ever
cleared by a close - the outside press, Escape, the close button, or that re-measure.

## The change

In `tools/verify-collisions.mjs`:

- the card H opened is read off the DOM as its chip key (`line 324`), so the section can talk about the same card
  rather than any card;
- the close the screenshot step causes is PINNED as the measured behaviour (`line 345`), and the card is then
  re-opened by the reader's own press on the row's collision chip (`lines 348-354`) before the ruling runs. The ruling
  section is about the press writing to the pair; it no longer depends on a card surviving a press somewhere else;
- the closing "no console error" check gains the failed-request list its sibling
  `tools/verify-collision-absence.mjs` already uses (`line 413`). A failed load's console text carries no URL, so the
  favicon 404 a fresh browser profile always makes was the one entry the old filter could never drop.

Nothing in the panel changed. The card survives the repaints, the outside press closes it by design, and the gate now
proves both instead of tripping over the second.

## The run

`node tools/verify-collisions.mjs`, 39 of 39 checks, exit 0 (was 23 of 25, exit 1). The sibling absence gate,
`node tools/verify-collision-absence.mjs`, 27 of 27, exit 0.

The full suite has four failing test files on this tip and they fail identically on a `git archive origin/main`
export: `test/gateway-permissions.test.js` (module load reads `config.json`, absent from a linked worktree),
`test/assistant-profile.test.js`, `test/assistant-search-scroll.test.js`, `test/child-route.test.js` and
`test/header-controls.test.js` (one assertion each). None of them names this change; this landing touches
`tools/verify-collisions.mjs` only.

## The version and the base

1.143.1, a patch: a gate and its check, no panel behaviour. The branch was cut from `158d0f69`; `origin/main` was
already at `c2bd55f0` (1.143.0 and the 659-release changelog), so the branch was rebased onto it first. The four
commits it carried were already on main through the squash landing `d069636e` (#817) and the rebase dropped them as
patch contents already upstream, which is why this branch now carries only this fix and its bump.
