# Landing: a queued re-ask is still a re-ask (2.20.3)

The queued Clarify re-ask landed in 2.20.1. This is the follow-up that keeps its promise: the
turn the reply queue starts from a queued re-ask is the RE-ASK, not an answer to the question
it asks again, and the panel's record of that re-ask stops reading as queued once the turn
exists.

## The defect this closes

A queued re-ask reaches a turn through the reply queue. That turn was posted as an ordinary
held reply, so its origin was `held-reply`, and `readerReplies` (`lib/clarify-history.js`)
counted it as evidence that the reader had ANSWERED the question. The row flipped from missed
to "answered in a reply" pointing at the very turn that asked the question again, and the
popup stopped offering the Re-ask button because the panel believed the question was settled.

Two more things went unrecorded once the entry left the queue. The queued record kept saying
"queued - sends when turn X ends" after the turn had already started, and after a drain there
was no write-back at all: the record could never stop being queued, and a second press stayed
`already_queued` about a message that had already gone.

The probe that named the first one, on the landed bytes: a closed question, a held-reply turn
carrying its re-ask text, and `clarifyItems` answered `state: "replied"` with `reply.jobId`
set to that turn.

## What changed

**The record travels with the text.** `chQueueReask` (`public/clarify-history.js:1170`) does
not hand `queueReply` a bare string any more. It passes an origin naming the record it quotes:

    { kind: "clarify-reask", by: "reader", clarifyKey, seq }

`queueReply` (`public/board/replies.js`) keeps it on the entry, writes it into the held
record (`postHeldReply`) and restores it when the page reloads the panel's records
(`applyHeldReplies`). The drain passes it to `sendReply`, and the body this page posts itself
carries it to `/api/agents/reply`.

**The panel carries it too.** `pickOrigin` (`lib/held-replies.js:99`) accepts exactly four
fields and drops the rest, so a held record survives a restart with its kind. `sendHeldReply`
(`server.js:3848`) builds the turn's origin from the record instead of stamping `held-reply`
on everything: an unknown record still reads `held-reply`, which is what it always did.

**The question stays honestly missed.** `readerReplies` already skips the `clarify-reask`
kind (that is the rule the first landing added for the direct path). With the origin carried,
the queued turn is skipped on every route to the turn: this tab, another tab, and the panel's
own replay after a restart.

**The record is told what became of the entry.** The drain posts one write-back to
`/api/clarify/reask` when the entry leaves the queue: `sent` (`clarifyReaskRecord`,
`public/board/replies.js:753`) when a turn exists, `abandon` when the entry is taken back by
the x, when its session is gone, or when the panel's own replay settled it some other way.
The route (`routes/clarify-history.js:144`) turns those into `store.sentQueuedReask`
(`lib/clarify-history.js:750`) and `store.abandonQueuedReask`: after `sent` the record reads
`queued: false` with its `sentAt`, the popup draws "re-asked" instead of "queued", and a
second press is the ordinary already-re-asked refusal. After `abandon` the record is released
and the button sends normally again.

A session the board no longer holds is now its own answer: `sendReply` reads
`unknown_thread` as a settled entry (`gone`), takes it off, and releases the clarify record,
because nothing will ever create that thread again.

## Evidence

- `test/clarify-reask-queued.test.js` and `test/clarify-history-reask.test.js`: 24 tests, all
  passing. The new ones pin: the queued press carries the origin through `queueReply`; the
  drain starts exactly one turn WITH that origin; a second drain starts nothing; a gone
  session releases the record; `sent` ends the queued record and a second press reads
  `already_reasked`; `abandon` releases it and the next press sends; and a `clarify-reask`
  turn leaves the item `closed` where a `held-reply` turn would flip it to `replied` (both
  sides asserted, so the test fails if the defect comes back).
- `node tools/verify-clarify-reask.mjs`: 52/52 checks. Section 8 is new: the stub completes
  the busy run, the queued re-ask goes out into the same thread exactly once, the started
  turn's job reads `origin.kind = "clarify-reask"` with the record's key, the question still
  reads `closed` (not `replied`), and the record stops reading as queued.
- `npm run test:changed`: green.
- `npm run verify:row-chips`: 101 checks, 0 failed.

## Files

- `routes/clarify-history.js`: the `sent` and `abandon` write-backs.
- `lib/clarify-history.js`: `sentQueuedReask`.
- `lib/held-replies.js`: `pickOrigin`, the origin field on a held record.
- `server.js`: the held record's origin reaches the turn it starts.
- `public/board/replies.js`: origin on the entry, the held record, the turn; the write-backs
  from the drain, the x, and a gone session.
- `public/clarify-history.js`: `chQueueReask` names the record it quotes.
- `test/clarify-reask-queued.test.js`: three new tests, two extended.
- `tools/verify-clarify-reask.mjs`: section 8.
