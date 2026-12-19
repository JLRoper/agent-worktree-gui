# The task card's title on the first row - 3.29.2

The reader's ask, on a screenshot of card #1283: the title belongs on the FIRST row, immediately after the status
chip, and it should WORD-WRAP onto a second line when it is long instead of running under the five action presses.
The presses do not change - same five, same place, same behaviour, never shrunk and never pushed off the first row.

Before this row the full card's head was identity only (queue row 978): the marker, `#id` and the state word, then
a wide gap, then the five presses at the card's right edge, and the title on its own 13px line UNDER the head,
clamped to two lines. A long title therefore spent a whole line of the card on nothing but itself, and anything past
its second line was cut away.

## What changed

- `public/board/queue-detail.js`: the head draws the marker, the id, the state and the TITLE, in both modes; the body
  no longer draws a second copy of the title. The compact card (the Initiatives tab's fold) keeps its one-line title
  through its own CSS, unchanged.
- `public/queue.css`: `.as-qpane .as-task-title` is the head's flexible item - `flex: 1 1 auto` with `min-width: 0`,
  because a flex item will not shrink below its content without the zero, which is what made a long title overflow -
  and it wraps with NO clamp, so a long title takes as many lines as it needs. The five presses are the card's own
  actions column, a sibling of the body that never shrinks, so they hold the first row and their size at every
  width. Nothing about the presses, their markup or their handlers was touched.

## The snapshots

All five are Chromium screenshots of `tools/verify-queue-title-row.mjs`'s own sandbox panel (its own port, config and
queue file, a dead `apiServer`), of one card carrying card #1283's own title: "the boot's long pole is now the
REMOTE phase: 236 s summed, and four projects each take a uniform 21.5 s".

| file | what it shows |
| --- | --- |
| `before-1160.png` | the 1160px frame on the base tree: the title on its own line under the head, the five presses alone on row 1 |
| `after-1160.png` | the same frame on this tree: the title on row 1 beside all five presses, one line |
| `before-480.png` | the 480px float on the base tree: the title on its own line, cut at two lines ("...each take a...") |
| `after-480.png` | the same float on this tree: the title wraps to four lines inside its own box, the five presses still on row 1 |
| `after-480-long.png` | a 200-character title at the same float: six lines, never overlapping a press |

## The measurements

Both frames, one card, one harness; the numbers are the gate's own JSON ledger.

| reading | 1160px base | 1160px now | 480px base | 480px now |
| --- | --- | --- | --- | --- |
| title's line count | 1 | 1 | 2 (clamped) | 4 |
| title's painted box | 15.6px | 15.6px | 31.2px | 62.4px |
| head height | 15.9px | 17.9px | 15.9px | 62.4px |
| card height | 109px | 94.4px | 173.1px | 187.4px |
| title's left edge | 37px | 115.8px | 37px | 115.8px |
| the five presses, top offset from the head's top | 0px | 0px | 0px | 0px |
| every press's width | 21px | 21px | 21px | 21px |
| the card's own horizontal scroll | none | none | none | none |

- At 1160px the card is 14.6px SHORTER: the title's own line is gone and the head absorbed it.
- At 480px the card is 14.3px TALLER, and every pixel of that is the two extra title lines the 2-line clamp used to
  hide. That is the trade the reader asked for: the title is readable instead of cut. A 200-character title at the
  same float reads six lines and 218.5px.
- The chips row and the session row below the head did not change: the meta line is one line 13.7px tall, exactly
  its own pills, at BOTH widths; the session row is 15.8px with its 27px left inset at both; and the space they are
  given is the body's own - 1px from the head to the chips row and 2px from the chips row to the session row (the
  body's 1px gap plus the facts line's own 1px margin) - identical before and after the move, at both widths.

## The gate

`npm run verify:queue-title-row` (`tools/verify-queue-title-row.mjs`) measures the arrangement at both frames and
presses every button for real: the move press opens and closes its popover, and queued, parked and done each write
the state to the queue file (read back through the route), and delete removes the row. It reads 61/61 on this tree.

Run against a `git archive` of the base tree it reads 47/61, and 14 of its failures are the placement claims by name
("the title is on the head's first row", "the head reads mark, id, status, TITLE", "the same title wraps to a second
line", "the title took the squeeze, not the presses", and the four 480px numbers), which is what makes it a gate
rather than a description.

The older `tools/verify-queue-title.mjs` recorded queue row 978's arrangement - the title on its own line, clamped
to two - which this row removes; it is declared FROZEN EVIDENCE of 7fd2d32a rather than left asserting a layout no
tree has any more.
