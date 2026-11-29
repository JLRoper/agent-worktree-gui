# Landing note - the queue archive (1.202.2)

## The trim, quoted

`lib/assistant/queue.js` `capTasks` drops the oldest DONE rows first, then the oldest of whatever is left:

```js
for (const t of list) {
  if (drop.size >= excess) break;
  if (t.state === "done") drop.add(t.id);
}
for (const t of list) {
  if (drop.size >= excess) break;
  drop.add(t.id);
}
```

In one line: a queue file over 200 rows drops DONE rows in list order until the excess is covered, and only then the oldest rows of any state.

## What the reader gets

Every row that CLOSES is written to `queue-archive.json` beside its `queue.json`, on the same write that closes it, as one entry with five fields:

```json
{ "id": 210, "title": "land the queue archive", "closedBy": "reader",
  "closedAt": "2026-11-29T10:00:00.000Z", "reason": "landed on the turnover branch" }
```

- The archive is written BEFORE the queue file. A crash between the two leaves an entry for a row that still reads open, which the retry finds and skips; it never leaves a closed row unrecorded.
- Ids are stable. The entry keeps the row's id, `nextId` floors above the highest archived id (so an id is never handed out twice, even from a hand-edited file that lost its counter), and `archivedTask(file, id)` resolves an id the queue no longer holds.
- `readQueueArchive(file)` returns `{found, error, entries, byId}`, one normalised entry per id.

What happens to the two awkward rows:

- **A row that is both old and open** is still dropped by the cap when the excess is larger than the number of DONE rows in the file, and it is NOT archived. The archive records closures; an open row never closed. The cap has to bound the live queue, and this change protects the history of landed work, not parked work that nobody closed.
- **A row closed twice** has ONE entry, and the first close stands. `setTaskState` on a row that is already done answers `changed: false`, so no second write happens; a reopen (`queued`) and a second close keep the entry already written rather than rewriting who closed it, when, and why.

Compatibility, measured rather than promised:

- A queue file written before this change loads unchanged: the load path never reads the archive, and the archive is a separate file, so an old `queue.json` parses exactly as it did.
- The archive file is created on demand, by the first write that has a closed row to record. A file with no closed rows written after this change leaves no `queue-archive.json`.
- That first write also backfills the DONE rows an old file still carried, and it reads the previous file UNCAPPED, so it archives the rows a capped read had already hidden (a 215-row old file loses 15 rows to the read's cap today; all 210 closed rows reach the archive on the write).

## The code

- `lib/assistant/queue.js` - `QUEUE_ARCHIVE_NAME`, `QUEUE_ARCHIVE_VERSION`, `queueArchivePathOf`, `normArchiveEntry`, `readQueueArchive`, `archivedTask`, the private `writeQueueArchive` and `readQueueTasksRaw`, and the reworked `writeQueueFile`: collect closed rows from the incoming list and from the previous file, append what the archive does not already hold, write the archive, then write the capped queue with the archive-aware `nextId` floor. The archive write retries the Windows rename (EPERM/EBUSY onto a target a scanner holds) and falls back to a direct write, the same rule `lib/held-replies.js` uses.
- `test/queue-archive.test.js` - the five cases below.

## Before this change

Probe against the unchanged module, 210 closed rows plus 5 open rows written in one go:

```
rows written: 215 | rows readable: 200
lost ids: 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15 | all lost are done: true
lost row 1 title/reason still anywhere? false
archive file exists: false
readQueueArchive export: undefined | archivedTask export: undefined
```

And the new test file, run before the implementation existed:

```
SyntaxError: The requested module '../lib/assistant/queue.js' does not provide an export named 'archivedTask'
```

## After

```
rows written: 215 | queue readable: 200 | open rows kept: 211,212,213,214,215
archive entries: 210 | ids 1..210 archived: true
queue still holds #1: false | #1 resolves: {"id":1,"title":"landed row 1","closedBy":"reader","closedAt":"2026-11-02T00:00:00.000Z","reason":"closed reason 1"}
```

The five cases in `test/queue-archive.test.js`:

1. 210 closes, each its own write: the queue stays at 200, every closed row is in the archive with its id, title, closer, clock and reason, all five open rows keep their ids and order, and the 15 oldest closed rows that left the queue still resolve by id. The state directory holds exactly `queue.json` and `queue-archive.json`, no temp file.
2. A row closed twice: one entry, the first close standing, and a requeue plus re-close does not rewrite it.
3. An old queue file loads unchanged (both rows, untouched reason and detail, `nextId` 7), no archive exists after the read, and the first write creates it with only the closed row.
4. A 215-row old file: the read caps to 200, the write archives all 210 closed rows, including the 15 the read had hidden.
5. An archived id is never handed out again after a hand-edit that drops `nextId`: the written counter is 103, above the highest archived id 102.

## Focused tests

```
node --test --test-concurrency=4 test/queue-archive.test.js test/assistant-queue.test.js test/queue-order.test.js \
  test/queue-holds.test.js test/queue-wave-id.test.js test/queue-task-refs.test.js test/queue-thread-trees.test.js \
  test/queue-sweep.test.js test/queue-state-hold-route.test.js test/queue-single-press.test.js \
  test/spawn-queue-link.test.js test/scan-queue.test.js
tests 171 | pass 171 | fail 0
```

No other suite was run: the change touches `lib/assistant/queue.js` and its own new test.

## Landing shape

This tree's LANDING line names the turnover branch `20261129_0522_TASK-743_the-queue-drops-done-row` as the destination, local only, with no push and no pull request: the reader decides when that branch lands. The version is bumped and tagged together (`1.202.2`, tag `v1.202.2`) so `npm run verify:version-tags` stays green, and the tag is not pushed (the bump runs with `--no-claim`). 1.202.1 was already anchored by another branch when the bump ran, so the bump skipped to 1.202.2.
