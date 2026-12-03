# Landing note: the per-assistant ready chip (1.222.1)

## The mismatch, in one line

`GET /api/initiatives` counts five task states per assistant, `{queued, running, ready, done, parked}`, but the
per-assistant strip on the Initiatives tab drew four chips, so `counts.ready` was carried by the route and never
drawn: an initiative whose only task was ready showed a task count of 1 and no chip that accounted for it.

## What changed

- `public/core/initiative-fold.js`: `COUNT_CHIPS` gains `ready` between `running` and `completed`, the position the
  state is entered from. It is the one chip marked `optional`, and `countChips` draws it only while its count is
  above zero. The other four keep their always drawn zeros, so their columns never shift. A strip with ready work
  sums to the task count the assistant row shows; a strip with none keeps its four chips and their counts.
- `public/core/link-kind.js`: `READY_TONE` is the Links classifier's own ticket entry, the literal `#9ecbff` that
  `initiatives.css` declares as `--tab-ready`. The strip takes the ink from that one map, so the same word paints
  one colour on the Links tab and the Initiatives pane, and no second blue is declared.
- `public/assistant.js`: the strip writes the chip's `style` attribute when the module gives it one. Only the ready
  chip has ink; the tooltip and the label still come from `countChips`.
- `routes/initiatives-read.js` is untouched: the route's five key answer and its pin in
  `test/initiatives-route.test.js` are exactly as they were.

## The three cases the row names

1. A strip whose counts carry ready draws five chips, in the order queued, running, ready, completed, parked, and
   their sum equals the task count. A ready-only row draws the four zeros plus `1 ready`, summing to 1.
2. A strip with zero ready keeps four chips, keeps every other count, and does not draw a fifth chip.
3. The route test passes unchanged: 17 of 17.

## What was run

| command | answer |
|---|---|
| `node --test --test-force-exit test/initiative-fold.test.js` | 30 pass, 0 fail (includes the three new cases) |
| `node --test --test-force-exit test/initiatives-route.test.js` | 17 pass, 0 fail, file unchanged |
| `node --test --test-force-exit test/link-kind.test.js` | 9 pass, 0 fail |
| `npm run verify:row-chips` | 101 checks, 0 failed |

Version 1.222.1, a patch: the change draws a count the route already carried, and adds no new surface or route.
