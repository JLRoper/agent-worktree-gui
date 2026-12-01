# Pipelines: a task's stage sequence

A pipeline in this panel is the sequence a TASK is carried through: the stages, the gate that ends each stage, the
handoff that joins one stage to the next, and the loop a review round may take. A pipeline is a **PDL document** in
`config.pipelineBundleFile` (default `state/pipeline-bundle.json`), and a queue row carries the one it is on as
`pipelineRun`. `docs/task-pipeline.md` is the model and the driver; `docs/pipeline-sources.md` is the recon that made
this the panel's one reading.

A TREE carries no pipeline. The per-tree ladder (`local -> investigation -> turnover`), its kinds and refusals, the
record that held each tree's rung, the chip that drew it, the Settings kind selector and the switch route were all
removed: the word "pipeline" now means the task's stage sequence and nothing else. `state/pipelines.json` and
`pipelines.seed.json` are gone, so `GET /api/pipelines` answers with the bundle's `pdl` block and no second list.
Nothing writes a rung, and a job record left over from the rung era keeps a stale `pipeline` field that nothing reads.

## What a tree still stores: a wait

The one per-tree fact this panel keeps is what the tree is **waiting on**. The stage timer must not be a sleeping
worker: a worker that runs `sleep 1800` holds a run slot, and the panel's own run cap (`jobMaxRuntimeSeconds`) turns a
healthy review into a failed card. So the `wait` stage's turn reads the host once and ENDS, and the panel re-checks on
its own clock.

The book is `state/tree-waits.json` (`lib/paths.js` `treeWaitsFile`), keyed by the tree's path. A record holds only:

```json
{
  "pipelineWait": { "kind": "review", "stage": "wait", "pipeline": "sefl-review-loop", "gate": "G4" },
  "reviewRead": { "stage": "wait", "check": "pr-comments", "state": "OPEN", "at": "2026-11-02T15:31:07.412Z" },
  "crossings": { "H-04": 1 }
}
```

- **`pipelineWait`** is the hold. `kind: "review"` is the reviewer's answer (an hour out, then two, then four, then
  capped); `kind: "run"` is the stage's own worker, keyed to the job and thread that is working it.
- **`pipeline` and `stage` are the WAIT's own**, not a rung's. `lib/jobs.js` `pipelineDefinitionOf` reads that id from
  the PDL bundle and from nothing else, so a tree with no record at all still resolves a wait that names its document.
- **`reviewRead`** is the stamped host read. The timer is the only reader of a review exit, and the driver has no
  reader of its own, so the fact is written on the record BEFORE the wait is settled: a read that ends the pull
  request clears the wait and leaves the reason it stopped.
- **`crossings`** is the count a capped loop has spent, so `H-04`'s three rounds are real across restarts and panels.

`lib/pipelines.js` owns the book (`TreeWaits`); `lib/pipeline-waits.js` owns the pure wait model (the exit read, the
due/claim/settle clock, the two host payloads); `lib/jobs.js` owns the sweep the server's one ticker calls.

## The clock

- **One ticker, not one timer per tree.** A single interval asks which records are due, and each due record is one
  host read: the pull request's reviews and comments, or one job-store read for a run hold.
- **The wake is a turn on the same thread**, not a new conversation. Nothing arrived is a reschedule, never a wake.
- **Idempotent by claim.** A due record is claimed (`claimedAt`) before a wake is started; a claim older than the
  grace is reclaimed, because a crash between the claim and the run is the one failure this has to survive.
- **A pull request that has ENDED ends the walk.** `DECLINED`, or `CLOSED` without a merge, is a close: the fact is
  stamped, the wait is cleared, and no later stage is entered.
- **A run's end asks the sweep at once.** The settle fires `Jobs.onStageSettled`, and the server runs one tick on the
  next event-loop turn, so the row moves at the settle's own instant rather than at the next minute.
- **The driver is the fallback, never the second owner.** `lib/task-pipeline-drive.js` leaves a row alone while the
  book holds it on that stage and visit, and takes it back past the first-refusal window.
