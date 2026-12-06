# Queue card chip swap, 2.11.8

Row 1009 moves the initiative and pipeline chips from their own bottom row onto the meta row, after the budget, in
the order budget, initiative, pipeline. The reason/tree/files/attempts/detail disclosure moves to the card's last
row, where the two chips were. The agent and tree sub-row does not move.

## The captures

- `before-row-480.png`: a plain queued card at the 480px float before the change. Chips: project and budget on the
  meta line, agent sub-row, then no initiative, assistant decides and the flow glyph on a row of their own.
- `after-row-480.png`: the same card shape after the change. The meta row reads project on one line, then budget,
  no initiative, assistant decides and the flow glyph in that order. The agent sub-row is unchanged.
- `after-audit-row-480.png`: the audit-shaped row (106-character title, run-ended reason, tree, files and detail
  folded) after the change. Its disclosure reads `reason - tree - files` as the card's last row.

## Measured numbers

`node tools/verify-queue-title.mjs` on this tree, 1440 x 950 viewport, 480px float:

- the meta row's controls read left to right as budget, initiative, pipeline: budget x 929, initiative x 1001,
  pipeline x 1065, in that order;
- the disclosure is the body's last element child and its summary says `reason`, `tree` and `files`;
- the plain queued row is 109px, the same as before the change: the swap itself adds no height;
- the audit-shaped row is 125px, 15px over the 109px T1.1 and R1.1b floor. The 296px body cannot hold the project
  word and the three chips on one 14px line, so the chips take the meta row's second line, and the disclosure the
  reader moved to the bottom is one more closed line. The pipeline-only row the chips came from is gone, which is
  the line that pays for the meta wrap; the bottom disclosure is the remaining 16px.

The gate's own before run read 109px for the audit-shaped row with the fold on the meta line. That is the
comparison the brief names, and this change deliberately spends that line on the reader's layout.
