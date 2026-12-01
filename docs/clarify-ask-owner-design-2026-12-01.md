# Ask owner: a permanent hand-off control on every clarify card

This page is a design, not a description. It says what a clarify card does today, adds one control to every card, and
names the record, the message, the cap and the proofs that make the control real. Nothing here changes the four kinds
a card offers, and nothing here lets the panel answer for the reader.

Measured at `9d51f30e` (agent-worktree-gui 1.204.2, 2026-12-01), in the worktree
`C:/ProjectDevelopment/agent-worktree-gui/.worktrees/clarifyAskOwner-8a66c2`, branch
`wtgui/clarifyAskOwner-8a66c2`. Every `file:line` below was read in this tree at that commit.

> Verdict: every clarify card gains one permanent row, `Ask owner`, drawn beside the four directions and never counted
> as one. Pressing it parks the card WITH an owner: the assistant that owns the asking run, or the director when the
> asker is an assistant's own turn. The owner is woken with the question verbatim, its choices, the asking thread and
> tree, and the sentence that the user asked THEM to decide. The reader's own controls stay live for the whole wait.
> The panel never default-answers behind the owner, returns the card to the reader at a stated cap, and records who
> decided and why.

## Contents

1. [What a card is today](#1-what-a-card-is-today)
2. [The control and where it sits](#2-the-control-and-where-it-sits)
3. [Who the owner is](#3-who-the-owner-is)
4. [The message the owner receives](#4-the-message-the-owner-receives)
5. [The wait, the cap, and the return](#5-the-wait-the-cap-and-the-return)
6. [Recording who decided and why](#6-recording-who-decided-and-why)
7. [The ANSWER line the owner writes](#7-the-answer-line-the-owner-writes)
8. [What does not change](#8-what-does-not-change)
9. [What could break](#9-what-could-break)
10. [Build order and proofs](#10-build-order-and-proofs)

## 1. What a card is today

### 1.1 One raise site, one record

Every agent card is one `clarify` tool call, and the panel hears it as `clarify.request`. The record the card draws is
written at that seam:

| step | where | what it does |
| --- | --- | --- |
| the prompt arrives | `lib/jobs.js:4874` | the `clarify.request` branch |
| the record is written | `lib/jobs.js:4903` | `j.question`: key, requestId, question, choices, shape, links, multiSelect, base, window |
| the choices are copied verbatim | `lib/jobs.js:4912` | `.map(String).filter(...)`, no repair |
| the shape is classified | `lib/jobs.js:4919` | `checkChoices`, a measurement that never blocks |
| the window is the gateway's | `lib/jobs.js:4887`, `:4941` | `timeout_s` first, else the one config resolution; `deadline` counted from arrival |
| the durable row | `lib/jobs.js:4954` | `noteQuestionAsked`, the clarify history |
| a settle closes it | `lib/jobs.js:4960` | `clarify.settled`, unless this panel's answer is in flight |
| the answer route | `routes/jobs.js:167` | `POST /api/jobs/answer` |
| where the answer lands | `lib/assistant.js:6330` | `deliverClarifyAnswer`, four delivery modes from `lib/clarify-answer.js:52` |

The job record is what the page draws. `lib/jobs.js:1534` puts `question` on the card's summary, so a field written
on `j.question` reaches every surface without a second read.

### 1.2 The four directions, and the answer that is not one

`lib/clarify-shape.js:21` fixes the vocabulary (`Finish:`, `Deeper:`, `Route:`, `Ask:`) and `checkChoices`
(`lib/clarify-shape.js:100`) counts it. The card draws the offered labels as `.tq-choice` buttons inside
`.tq-choices` (`public/app.js:2470`), and it draws the no-preference answer LAST in the same block
(`public/app.js:2484`, `:2544`). That row is its own answer VALUE, posted verbatim through the same route
(`public/core/clarify-choice.js:23`). The no-preference row is the precedent this design follows: a control that is
permanent, visible on every card, and outside the count of directions.

### 1.3 What has no answer today

A reader who cannot decide between the offered directions has three paths today: pick one, type words, or press
"Doesn't matter". None of them asks the assistant that owns the run, and the two existing paths that could take a card
sideways do not exist:

- the hourly re-ask asks the READER again (`lib/assistant.js:4297`);
- the `auto` autonomy path can answer a parked question itself when a standing rule named a choice
  (`lib/assistant.js:4342`), which is exactly the "default answer" this design must not allow while an owner holds
  the card.

So the new control is not a convenience over an existing path. It is the missing fourth thing a reader can do with a
question they do not want to decide.

## 2. The control and where it sits

### 2.1 A sibling row, not a fifth choice

The control is drawn as one row, `.tq-owner`, immediately AFTER the `.tq-choices` block and before the note and the
typed box:

```js
// public/app.js, inside questionPrompt's return
${rows ? `<div class="tq-choices...">${rows}${noPrefRow}</div>` : ""}
${questionOwner(q, turn)}
<div class="tq-note ...">
```

Why there:

- it sits beside the directions, which is where a reader looks for a way to answer;
- it is outside `.tq-choices`, so it carries no `data-qvalue`, is not counted by the shape strip, and cannot be read
  as a fifth direction. The strip measures `q.shape` only (`public/app.js:2438`);
- it is drawn for every live question, including a free-text card with no choices, because "ask the owner" is a way to
  answer a question with nothing to choose between;
- it is above the clock, because the clock is the expiry line and nothing to press belongs under it.

### 2.2 The four states on the record

One field carries the whole hand-off, written at the raise and updated in place:

```text
j.question.ownerAsk = {
  state: "ready" | "asked" | "returned" | "answered",
  offered: true | false,          // can this card be handed on at all
  assistantId, name,              // the owner the card would go to
  kind: "assistant" | "director",
  why,                            // why it is not offered, or what the state means
  at, until,                      // the press and the cap; null before the press
  decidedBy, decidedWhy           // who answered, and why that was their call
}
```

`state: "ready"` is what every card is raised with, so the control is PERMANENT: it is drawn on the very first paint,
before anything is pressed. `offered: false` still draws it, disabled, with the reason in its title, because a control
that vanishes is indistinguishable from a feature the reader does not have.

### 2.3 What each state draws

| state | the row | the card |
| --- | --- | --- |
| `ready` | `[ Ask Assistant #2 to decide ]` | the four directions, the typed box, the clock, unchanged |
| `asked` | `[ Take it back ]` plus `Assistant #2 is deciding - back to you at 14:05` | every control still live; the head keeps its own sentence, because a second status sentence above the question would compete with the one the card already has |
| `returned` | `[ Ask Assistant #2 to decide ]` plus `no answer from Assistant #2 - the card is yours again` | unchanged, the reader answers as before |
| `answered` | nothing (the card is answered) | the answered line says who answered at the reader's request |

The row is a button with `data-qowner` and no answer value. Pressing it posts to one route
(`POST /api/jobs/ask-owner`), never to `/api/jobs/answer`, so no press of this control can ever be recorded as the
reader's answer.

## 3. Who the owner is

### 3.1 A worker's card goes to the assistant that owns the run

The panel already answers "which assistant owns this run" in one place: `assistantIdForJob`
(`lib/assistant.js:2384`). Its order is the feature: the run's assistant thread, then the tree the reader handed to an
assistant, then the run's own stamp, and nothing reads as Assistant #1 (`lib/assistant.js:2381`). That is the same
answer `fired()` uses to stamp the question alert (`lib/assistant.js:4034`), so the assistant whose Alerts pane already
holds this card is the assistant the control wakes. One run, one owner, one alert.

So for a worker's card:

```text
owner = assistantIdForJob(job) || PRIMARY_ASSISTANT
```

### 3.2 An assistant's own card goes UP, to the director

`isOwnRun` (`lib/assistant.js:4759`) is true for an assistant's own turn. Handing that card back to its own asker
would wake the very thread that is parked on it, and `flushWakes` holds a wake while its target's thread is live
(`lib/assistant/wakes.js:234`). The wake would wait for the answer it exists to produce.

An assistant's own card therefore goes to the director: the assistant record whose role is `assistant-director`
(`lib/roles.js:91`). The rule is stated as the reader stated it: an assistant's card goes up and not sideways. When no
director exists on this board, the control is drawn disabled with the reason `an assistant's own card goes up to the
director, and this board has no director`. The panel does not fall back to the asker, because that would be the
sideways wake this rule forbids.

### 3.3 When there is no owner at all

A card whose run resolves to no assistant and has no director to go up to is not offered the hand-off. The row is
still drawn, disabled, and its title carries the reason. Nothing is guessed: a wake sent to an assistant the routing
answer did not name is worse than a control that says why it is off.

### 3.4 What the owner is not

- not the queue row's owner by the watchdog's ladder (`sentryOwnerOf`), which puts the row first because it reports on
  work an assistant acts on. This control wakes the owner of the RUN, which is what the card's own alert already used;
- not the asking thread, which belongs to no assistant (or, for an assistant's own card, is the excluded case above);
- not a second reader. The reader stays the reader for the whole wait, and the card keeps offering every control.

## 4. The message the owner receives

The owner is woken through the panel's one wake queue (`lib/assistant/wakes.js:158`), addressed with `exact: true` so a
failed owner cannot have the ask delivered to another assistant while the card says it is deciding. The wake carries
one message built by `lib/clarify-owner.js` `ownerAskMessage`, and the message holds, in this order:

1. `The user asked you to make this decision.` This is the sentence the reader asked for: the reader's press, not a
   standing rule and not the panel's suggestion.
2. the question, verbatim, in quotes;
3. every offered choice, verbatim and in the card's order, including a `(Recommended)` suffix, because that is what the
   gateway decodes;
4. the asking thread, the tree and the run, so the owner can see whose work is parked;
5. the card id and the cap: `answer before <HH:MM>`, or the card goes back to the reader;
6. the exact line to write: `ANSWER <card id> | <one offered label as written, or your own words>`;
7. what silence means: the card returns to the reader and nothing is decided for them.

The question and the choices are copied, never summarised. A message that paraphrases the question is a different
question, and the owner would be deciding the panel's version of it.

## 5. The wait, the cap, and the return

### 5.1 The owner's window, inside the gateway's

The gateway's window is the outer bound, and the panel never invents one (`lib/jobs.js:4887`). The owner gets a
sub-window with a reserve, so a failed hand-off still leaves the reader time to answer. `lib/clarify-owner.js` owns the
arithmetic:

```text
OWNER_CAP_MS      = 5 * 60_000   // a turn that must read the card and decide
READER_RESERVE_MS =    60_000    // the reader's minute after the hand-off ends
OWNER_MIN_MS      =    60_000    // below this, the control is drawn disabled

until = min(now + OWNER_CAP_MS, deadline ? deadline - READER_RESERVE_MS : Infinity)
offered = until - now >= OWNER_MIN_MS
```

| the card | the window | what the reader sees |
| --- | --- | --- |
| this host's 300 s window | 240 s for the owner, 60 s kept | the control offered, `back to you at 14:05` |
| the gateway's shipped 90 s default | 30 s, below the floor | the control drawn, disabled: `only 30s of the gateway's window is left - too little to hand this on` |
| no window (`timeoutSeconds: null`) | the 5 minute cap | the control offered, the reader has unlimited time after it |

The card shows one absolute local time, not a second progress bar. The one bar on the card stays the gateway's, so the
reader never has two countdowns to reconcile.

### 5.2 The server owns the return

The route writes `until`. A sweep on the same clock the approval sweep uses (`lib/jobs.js:1023`, five seconds) flips
the state to `returned` when the clock passes, unless an answer is in flight
(`lib/jobs.js:6533` `questionAnswerInFlight`). The sweep emits the job, so every copy of the card repaints. The page's
own tick may paint the same sentence between polls, but it cannot return the card by itself.

`lib/clarify-owner.js` `ownerAskSettle` is the whole decision and is pure: given the record, the time, the gateway
deadline and whether an answer is in flight, it answers `{state, changed, why, line}`. That is the function the cap
fallback test pins.

### 5.3 Never a default answer behind the owner

While `ownerAsk.state === "asked"`:

- the `auto` autonomy path does not answer the question (`lib/assistant.js:4342` is gated on the state), so no standing
  rule can decide a card the reader handed to a person;
- the hourly re-ask does not ask the reader again (`lib/assistant.js:4297` is gated on the state), so the card is not
  pulled in two directions at once;
- the reader's own controls stay live. The reader may answer at any moment, and that answer wins the existing single
  flight (`lib/jobs/control.js:260`). The owner's later line is refused with the reason. A reader who
  changes their mind does not have to take the card back first; `Take it back` is there for the reader who wants to
  stop the owner spending a turn.

### 5.4 The five outcomes, one sentence each

| outcome | what happens | the sentence |
| --- | --- | --- |
| the owner answers before `until` | `ANSWER` is carried through `deliverClarifyAnswer` with `by: <owner>`; the prompt settles and the record keeps who decided | `answered by Assistant #2 at your request: <answer>` |
| the reader answers first | the reader's POST wins the single flight; the owner's later line is refused and journalled | `the reader answered while you were deciding; nothing was sent from your line.` |
| the cap passes with no answer | the sweep flips to `returned` and emits | `no answer from Assistant #2 - the card is yours again` |
| the gateway window closes first | the question closes as it does today; the owner row dies with the choices | `the gateway's window ran out while Assistant #2 was deciding - nothing was sent` |
| the owner writes after `until` or after the close | the carrying action refuses it by name; nothing is posted | `the card went back to the reader at 14:05, so nothing was sent; a new hand-off is the reader's press, not yours.` |

## 6. Recording who decided and why

Three records, all written from the act, none reconstructed later:

- `j.question.ownerAsk` while the card is open: the owner, the press time, the cap, the state and the reason.
- `j.questionDone` when it settles (`lib/jobs.js:6701`): the existing `by` field gains the hand-off facts, so the
  collapsed card can say `answered by Assistant #2 at your request, because the reader asked it to decide`.
- the clarify history row (`lib/clarify-history.js:480` `answered`): `answeredBy` is the owner's id and `via` is
  `owner`, so the popup can count cards decided by an owner separately from cards decided by the reader. The row also
  carries `ownerAsk`, written when the hand-off opens and closed when it ends.

The panel's journal gets one line at the press (`handed to Assistant #2 until 14:05, because the reader asked it to
decide`) and one at the end. A hand-off that is journalled twice is one hand-off, not two.

## 7. The ANSWER line the owner writes

The owner's turn ends with an action line, read by the existing grammar (`lib/assistant/actions.js:148`):

```text
ANSWER <card id> | <one offered label as written, or your own words>
```

`lib/assistant/apply.js` carries it through `deliverClarifyAnswer` (`lib/assistant.js:6330`), so the answer lands
exactly where the reader's own answer lands: the parked run's `POST /v1/runs/<id>/clarify` when it is alive, or a reply
on the asking thread when the run has ended. The carried-line ledger key is the turn and the line's place in it, which
is the same replay guard a `QUEUE` line uses (`lib/assistant/apply.js:369`).

What the owner cannot do, refused by name and journalled:

- answer a card it was not handed (`ownerAsk.assistantId` must be its own id);
- answer after `until`;
- answer with the no-preference literal (`lib/clarify-answer.js:35`): the owner was asked to decide, not to decline;
- add a fifth direction. A named label is posted verbatim, including its `(Recommended)` suffix; free words go through
  the typed-answer path.

## 8. What does not change

- The four kinds and the shape strip (`lib/clarify-shape.js:21`, `:100`, `public/app.js:2438`). The owner row is not a
  choice and is not counted.
- The Links block's reserved place (`public/app.js:2408`, `:2543`).
- The no-preference row, last, in its own dashed shape (`public/app.js:2485`, `:2544`).
- The typed answer and Send (`public/app.js:2505`).
- The gateway countdown and its spent state (`public/app.js:2517`, `:2556`).
- The four delivery modes (`lib/clarify-answer.js:52`).
- A card raised by the current build settles exactly as today. `ownerAsk` is one more field on the record; no existing
  branch reads it unless this build wrote it.

## 9. What could break

1. **The live question is not persisted.** `lib/jobs/persist.js:122` persists `questionDone` and not `question`, and
   `lib/jobs/restore.js:93` reconciles the history a restart leaves open. A restart therefore ends the hand-off with
   the card, and the card is not drawn at all after a restart. The journal keeps the press record, and the card never
   claims a wait that the process no longer holds.
2. **The owner's thread is live.** `flushWakes` holds the batch until that turn ends (`lib/assistant/wakes.js:234`).
   The card says the owner is busy when it was live at press time, and the cap still runs, because the gateway's window
   does not wait for the owner's queue.
3. **A disabled owner.** `wakeAssistant` returns `refused: "disabled"` (`lib/assistant/wakes.js:176`). The route reads
   that answer and leaves the card `ready` with the reason, never `asked` over a wake that never left.
4. **A card already waiting when this ships.** Its `deadline` is already written. The press recomputes `until` from
   that number, never from a new card's default.
5. **Two copies of the card.** The worktree session and the assistant pane can both draw it. The press is idempotent on
   the request id: a second press for the same prompt returns the existing `ownerAsk` and sends no second wake.
6. **Another surface settles first.** `clarify.settled` closes the prompt the moment the gateway takes an answer
   (`lib/jobs.js:4960`). A hand-off write that lands after the settle does not reopen a closed card; the settle wins,
   the owner's line is refused, and the history says who answered.

## 10. Build order and proofs

1. `lib/clarify-owner.js` (new, pure): `ownerWindow`, `ownerRoute`, `ownerAskOpen`, `ownerAskMessage`, `ownerAskLine`,
   `ownerAskSettle`. No clock, no store, no DOM.
2. `lib/jobs.js`: `ownerAsk` on `j.question` at the raise, through the injected `clarifyOwnerFor` hook; `askOwner`,
   `returnOwnerAsk`, `sweepOwnerAsks` and the `ownerAsk` facts on `questionDone`.
3. `lib/assistant.js`: `clarifyOwnerFor` (the routing rule and the director), `directorAssistant`, `handClarifyToOwner`
   (write, wake with `exact: true`, read the refusal), and the two gates that stop a default answer behind the owner.
4. `routes/jobs.js`: `POST /api/jobs/ask-owner` with the same fence as `/api/jobs/answer`.
5. `lib/assistant/actions.js` and `lib/assistant/apply.js`: the `ANSWER` verb and its carrying loop.
6. `public/app.js` and `public/console-turns.css`: `questionOwner`, the press handler, the flight key and the row's
   shape.
7. `lib/clarify-history.js`: the `ownerAsk` field on the row.

Proofs, all targeted:

| what | command | what it must answer |
| --- | --- | --- |
| the pure delivery decision | `node --test test/clarify-owner.test.js` | worker goes to its assistant, an assistant's own card goes to the director, no director is refused by name |
| the cap fallback | the same file | a 300 s card gives 240 s, a 90 s card is not offered, the cap returns the card with its sentence, an answer in flight holds it |
| the card keeps four directions | `node --test test/clarify-ask-owner.test.js` | the owner row is outside `.tq-choices`, the four values are unchanged, the control is drawn on a free-text card |
| nothing else moved | `npm run test:changed` | the files this diff names and the tests that import them |
| the project's gate | `npm run verify:row-chips` | the row and chip rendering this project pins |

## Appendix: the proofs, as run

All on `wtgui/clarifyAskOwner-8a66c2`, after the code above, on the same host:

| proof | answer |
| --- | --- |
| `node --test test/clarify-owner.test.js` | 27 tests, 27 pass, 0 fail |
| `node --test test/clarify-ask-owner.test.js` | 9 tests, 9 pass, 0 fail |
| `npm run verify:row-chips` | 101 checks, 0 failed |
| `npm run verify:clarify-card-links` | 23 of 23 checks passed |
| `npm run verify:clarify-card-base` | 22 of 22 checks passed |
| `npm run test:changed` | 392 test files in 2 batches; 2565 tests, 1 fail in the batch that ran alone, and the failure is a Windows `ENOTEMPTY` cleanup in `test/assistant-director.test.js`, which passes 16 of 16 when run by itself |
| `npm run verify:clarify-shape` | 33 of 36. The three failures PRE-DATE this work: the gate counts `button.tq-choice` and expects 4 on a four-direction card, and the no-preference answer has been drawn as a fifth `.tq-choice` since it landed (`public/app.js` at `9d51f30e`, the `is-any` row). This change draws the owner control OUTSIDE `.tq-choices`, so it neither adds nor removes a counted button |

The one availability limit the design states and the build keeps: a panel restart ends the hand-off with the card,
because the live question is not persisted (`lib/jobs/persist.js:122`, `lib/jobs/restore.js:93`). The journal keeps
the press record, and a card that is not drawn cannot claim a wait the process no longer holds.

