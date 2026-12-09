# Landing: a clarify re-ask on a busy thread is queued, not refused (2.21.0)

The Clarify popup's Re-ask button used to answer `409 thread_busy` when the asking thread held a live run, and the
reader's message was dropped on the floor. Now that press is **queued**: the panel writes the re-ask's own body behind
the running turn, hands the same body to the reply queue a typed next message joins, and the existing drain starts it
the moment the run ends. The popup says `queued ... behind turn <id>`, the row says the same, a second press is refused
as already queued, and a queue entry whose session disappears is released rather than left claiming a send.

## The defect this closes

The reader re-applied a question from the popup while its thread had a live run and got: "already has a live run
(54e9a82f running) - a re-ask would start a second run on the same files, so nothing was sent." The refusal's reasoning
was right - two runs on one thread duplicate every write - but its answer lost the reader's words. Everything needed to
hold them already existed: `state.replyQueue` and `drainReplyQueue` send a typed message when a turn ends, and the
panel's held-reply store makes that entry survive a tab or a restart (`lib/held-replies.js`). The re-ask was the one
reader-authored message that did not use it.

## What landed

- `routes/clarify-history.js:278` - step 7: a held `jobs.busyFor(thread)` answers **202 `{queued: true, text, thread,
  turn, running}`** with the FULL body the accepted send would have posted, instead of 409 `thread_busy`. The quote
  check (`reaskQuoteCheck`) moved ahead of it (`:263`), so a mutilated question is never queued for a later turn.
  `:223` resolves the thread before the one-send refusal, and `:225` abandons a queued record whose session is gone
  instead of answering "already queued" about a thread nothing can send into. `:142` answers the reply queue's two
  write-backs: `action: "abandon"` releases the record (the reader took the entry back), `action: "sent"` marks it
  drained.
- `lib/clarify-history.js:740` - `queueReask(entry, {thread, text, running})` writes `reask: {queued: true, jobId:
  null, waitingOn: <the live turn>, running, thread, key, chars, sha256}`; `beginReask` at `:699` answers
  `code: "already_queued"` for it, naming the run. `:769` `abandonQueuedReask` and `:779` `sentQueuedReask` keep the
  one-send record honest after the queue releases or drains it. The fields round-trip through `normalizeLoaded`, so a
  restart reads the same state.
- `public/clarify-history.js:1212` - the queued branch of `clarifyHistoryReask` pushes `body.text` into
  `state.replyQueue` through the SAME `queueReply(thread, text, files, {origin})` a typed next input uses (`:1222`),
  and says `queued for <thread> behind turn <id>`. `:337` draws `↻ queued ... · behind turn <id>` on the row instead
  of the button.
- `public/board/replies.js:199` - `queueReply` takes the entry's `origin`; `:755` `clarifyReaskRecord` tells the clarify
  store `sent`/`abandon` when the entry leaves the queue; `:888` treats a session the panel says is gone as a settled
  entry (removed, record released) rather than a retry that can never succeed; `:878` passes the origin to the send,
  and `:973` maps `unknown_thread` to the same removal.
- `lib/held-replies.js:118` + `server.js:3849` - a held record carries its `origin`, and the acceptance starts the turn
  with it, so a queued re-ask's turn keeps `origin.kind = "clarify-reask"` and
  `readerReplies` (lib/clarify-history.js) never counts it as the reader answering the question it asks again - in the
  tab that queued it, in another tab, or in the panel's replay after a restart.
- `test/clarify-reask-queue.test.js` - the popup press, the queue entry it writes, the drain that starts exactly one
  turn after the live run ends, and a lost session releasing the record.
- `test/clarify-history-reask.test.js` - the route's queued answer (body, thread and running turn), the second press as
  `already_queued`, the gone-session abandon, both write-backs, and a queued record surviving a reload.
- `tools/verify-clarify-reask.mjs` - the live gate. The stub gateway gained a control (`POST /__finish-busy`) that
  completes the busy run, and section 7 drives the whole story in a real page.
- `docs/using-the-board.md` - the popup's queued half, in the reader's own words.

## The proofs

- `npm run verify:clarify-reask` - **52/52** at 1440x980, in one browser run: the queued press says `queued for
  th-busy behind turn t-busy` and starts nothing; the row draws `↻ queued just now · behind turn t-busy`; a direct
  second POST answers 409 `already_queued` and starts nothing; the stub completes the busy run and the queue starts
  **exactly one** turn into `session_id: th-busy` carrying the stored question and the reader's line; no second turn
  follows; the record then reads `queued: false` with `sentAt`; a dead session is still refused by name.
- `node --test test/clarify-history-reask.test.js` - **18 tests, 18 pass** (the 14 that were there, the live-thread
  refusal replaced by the four queued cases).
- `node --test test/clarify-reask-queue.test.js` - **4 tests, 4 pass**: the press's body and held record, one send after
  the run ends, a gone entry releasing the record, a second press adding nothing.
- The topic glob `test/clarify-*.test.js test/queue-*.test.js test/reply-*.test.js` plus the held-reply store -
  **484 tests, 483 pass**; the one red (`queue-sweep` "a settle that carried no queue row fires no sweep", 0.43 s
  under 4-way load) passes **14/14 alone** in 7.8 s, so it is the concurrency flake this host carries, not this diff.
- The full suite, in two halves (the documented stall over ~600 files on this host): **half A** printed 2436 pass / 4
  fail and was stopped at 20.8 min (the run cap), with no summary block; **half B** printed 1413 pass / 14 fail and was
  stopped at its own 15 min bound (exit 124), also with no summary. The failing FILES were then run alone: 146 tests,
  138 pass, and every one of the 7 remaining failures reproduces identically in a `git archive` of the base
  (`cut-refusal` 1, `panel-supervisor-respawn` 4, `release-sweep` 1, `session-replaced-ui` 1 - same names, same
  actual/expected). Everything else that went red under 4-way load - `pipeline-assembly`, `pipeline-bench` (2),
  `landing-policy`, `spawn-row-token`, `spawn-stage-landing`, `steward`, `task-pipeline-drive`,
  `hermes-store-reads-worker`, `assistant-rename`, `assistant-role-resolution` - passes alone on this branch, so it is
  contention, not this diff. The file the half stalled on was `land-pr.test.js`: two of its landing scenarios printed
  (25 s and 103 s) and a third was still spawning children when the cap hit.

## Version

**2.21.0**. Minor, above the 2.20.0 the brief named as the floor: the change is reader-visible (a control that used to
refuse now holds the message) and every queued entry depends on the new record shape, so a patch would understate it.
No earlier number was claimed by another lane; `tools/version.mjs apply minor` chose it above `origin/main`.
