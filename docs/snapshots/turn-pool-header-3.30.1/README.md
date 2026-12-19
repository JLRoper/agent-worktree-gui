# The header's two figures (queue row 1286)

The panel's bar used to print one rate and a reader read it as model speed. It is the panel writing its own rows
(`store.stats.rowEvents`, lib/eps-ring.js). This landing names that figure in the chip and puts the provider's own
pace beside it: median and p95 of the completed turn gaps, pooled over the LIVE runs by lib/turn-latency.js and served
with the jobs.

The pair was photographed at 3.30.1 (`root` in `readback.json`), and the before half at v3.30.0, which is what `main`
was when the capture ran. The version is in each picture's own title line, so a later main is a new capture, never an
edit to these.

| file | what it is |
| --- | --- |
| `00-before-controls-1920.png` | v3.30.0, same fixture: `0 events · 0.1/s over 75s` and nothing in the bar saying what that counts; no turn figure exists, and the line beside the number is not drawn (the SVG's `hidden` attribute was never removed, which this row's screenshot caught) |
| `00-before-controls-1440.png` | the same bar at 1440 |
| `01-header-both-figures-1920.png` | v3.30.1: `row writes 0.1/s over 75s` and `turns median 9s · p95 8m20s (9 gaps, 3 turns)`, the line drawn between them |
| `02-controls-both-figures-1920.png` | the chip row alone, at 2x |
| `03-header-after-slow-turn-1920.png` | after `POST /api/jobs/stop` settled the slow run: `turns median 8s · p95 10s (6 gaps, 2 turns)` |
| `04-header-no-turns-1920.png` | a live run that has closed no gap: `turns: no completed turns in the window yet` |
| `readback.json` | the run's own record: both figures' words and hovers, the served pool, the width measurements at 1920/1760/1600/1440, and the page errors (none) |

## How the pair was taken

Both halves boot a sandbox panel (tools/panel-testkit.mjs) on a job store written before it starts, with a stub
gateway (tools/reset-harness.mjs) answering `running` for the seeded runs, and a seeded eps history so the panel's own
chip has a one-minute sample on the first paint. `--before` boots the same store on an unpacked `git archive main`;
the after half boots this branch. Nothing is pasted into the DOM: every word in the pictures was painted by the page
from what the panel served.

```
git archive main | tar -x -C <empty dir>
node tools/capture-turn-pool.mjs --before <empty dir> --out docs/snapshots/turn-pool-header-3.30.1 --json docs/snapshots/turn-pool-header-3.30.1/readback.json
```

The capture is the proof the row asks for, and it fails (exit 1) on any of: a chip that does not name row writes, a
turn figure that is not the served pool's own rendering, a figure that is clipped, the two figures off the chip row,
a turn figure that does not move when the slow run settles, anything but the explicit sentence when nothing is
measurable, or a before half that already named its rate or carried a turn figure. No Playwright on the machine is
exit 2, never a green.

At 1440 the header's BUTTONS spill to a second line, which is the bar's long-standing behaviour with ten controls in
it; the two figures stay on the chip row at every measured width, which is what the row asks for.
