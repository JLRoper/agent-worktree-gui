# The pager is the collapse gesture

A turn is an accordion, and a long thread is paged five turns at a time. Before this change the arrows moved the
window and nothing else: a reader who walked a thirty-turn thread with `▲` and came back with `▼` still had the whole
newest page open under them, because nothing had ever said the page they were leaving was a page they had finished
with. The turn they had just read was the one the card still opened on.

Now the gesture and the fold are one thing: **every turn on the page you just left folds.** Going up and back down is
how you close a thread behind you, and it is the only gesture that does it.

## What the rule covers, and what it deliberately does not

- **Both directions.** Up folds the page being read (including the turn the card had opened on); coming down folds
  the page that was only passed through. An arrow pressed at its own end moved nothing, so nothing folds.
- **A starred turn's pinned copy is not touched.** The pinned block sits above the page on *every* page, so it is not
  "the page I left". It is also the one copy the reader opened on purpose — and a pinned copy starts folded, exactly
  as it always has, because a pin is a reference to a turn and one that arrived expanded would push the page it is
  pinned above down. Its own copy *in* the page folds with the page like any other.
- **Nothing else moves.** Folding a page is one write per turn in the fold book: it does not change the page
  offset, the scroll position or the card's other strips.

## The fold book lives in one place

The two books — which copies are open (`turnOpen`) and which page a card shows (`turnPage`) — are written by
**`public/core/turn-fold.js`** and nowhere else. (There used to be a third, `turnCompact`, marking a closed turn as
a frozen snippet with its own six-line block. A closed turn is the one-line peek now, whoever closed it, so that
book and its block are gone; see "The closed turn, and its one shape" below.)

That is the point of the module. The rules were previously answered in two files: `public/app.js`'s renderer decided
"open" from the book and spelled the pager arithmetic three times (the page's slice, the count beside the arrows, and
the click that moved it), while `public/assistant.js` reached into `turnOpen` / `turnPage` itself to unfold the newest
turn for a queue row. The assistant's copy of the rule could not page to the turn it was opening — a reader who had
walked back to an older page landed on a card whose console was not on the page — and the page arithmetic its formula
used (`pages − floor(index / page size)`) is only correct when the thread divides evenly into pages: seven turns of
five put turn 3 on the newest page, and that formula answered page 1.

What the module owns, one answer each:

| The rule | The module | Was |
| --- | --- | --- |
| The key a turn copy is stored under (`<id>`, `pin:<id>`) | `key`, `idOf`, `isPinCopy` | spelled in `app.js` and parsed again in `assistant.js` |
| Is this copy open (the newest-of-a-card default, which opens only the reader's own turn; a pin folded) | `ownTurn`, `isOpen`, `setOpen`, `toggle` | `app.js` decided it, `assistant.js` wrote the map |
| Page count, the page's slice, the offset, the arrow press | `pages`, `range`, `offset`, `stepPage`, `pageForIndex`, `gotoPageForIndex` | three copies of the same sums in `app.js` |
| The gesture (the page just left), every turn, both copies | `foldPage`, `foldAll` | the page's fold did not exist; `foldAll` was a loop in two places |
| Put one turn in front of the reader (open, paged in) | `reveal` | three separate writes in two jump paths, a fourth in the assistant, one of them without the page |

`app.js` keeps its two render-side names (`turnKey`, `turnIsOpen`) as one-line delegations, so every call site in the
renderer reads as it did. `assistant.js` has no access to the books at all: its queue row's "open this turn" is
`wtTurnFold.reveal`. `test/turn-fold.test.js` asserts both: no `state.turnOpen` / `turnPage` write outside the module,
no read of them in `assistant.js`, no second spelling of the page size in `app.js`, and the module loaded before
`app.js` in `public/index.html`.

## A turn the panel woke stays folded

The default used to be "the newest turn is open", whoever woke it: a watchdog, a wake, a spawn or a row refresh that
landed a turn took the card and pushed the reader's own request up the page. The rule is now:

- **The newest turn is open only when the reader's own send started it.** That turn is the one with no `origin`
  record, and it is also the turn that draws no source chip. Everything else - `watchdog`, `assistant-wake`,
  `assistant-spawn`, `assistant-message`, `row-refresh`, `held-reply`, `clarify-fresh`, `clarify-reask`,
  `permissions-reask` - arrives **folded**, with its one-line peek, and opens on his click alone.
- **The discriminator is not re-derived here.** `public/turns.js` `turnSource` is the page's one derivation of which
  turn came from where (it answers `null` exactly for the turns that draw no chip, including a reply
  `by: "reader"`), and the fold book asks it by name (`ownTurn`), so a writer that adds a kind records it in
  `turns.js` and the default follows. The unit test drives both halves: the record itself when the page's function is
  absent, and the page's own answer when it is present.
- **The assistant's thread-open reveal is gated the same way.** `openAgentTurn` (public/assistant.js) used to unfold
  the newest turn whenever a queue row was opened, which forced a panel-woken turn open under the reader. It now asks
  `wtTurnFold.ownTurn(latest)` first, so his own turn still lands open and a wake's turn lands shut.
- **What did not change.** An explicit entry in the fold book wins over the default in both directions (his click
  opens a woke turn, his click closes his own); the pinned copy starts folded; `foldPage` folds every turn on the page
  the reader leaves; `reveal` still puts a turn in front of him when the panel jumps to one; the folded turn's peek
  keeps repainting as lines arrive; and a default writes no entry, because it is a rule and not a book.

- **The Ctrl+[ turns tier asks the same question.** `tierHasOpen` (public/app.js) used to answer the turns tier with
  the old default - "a card whose newest turn has no entry is painted open" - so a board whose only body was a woken
  newest turn read as a tier still open: the press folded a tier that was already shut, while the card under it drew
  the peek. The tier now asks `wtTurnFold.isOpen(state, latest, latest.id)` - the same predicate the card asks, which
  asks `turnSource` through `ownTurn` - so a woken newest turn reads folded in the tier too and the press moves up to
  the cards, and the reader's own newest turn reads open on both surfaces.

## The closed turn, and its one shape

A closed turn is **the head and one clamped line of its answer**. That is the whole of it, whether the reader never
opened the turn or opened it and closed it again, and whether it closed under a click, the pager's fold or the
"Previous turn on send" rule a new send applies.

There used to be a second closed shape: a `.turn-compact` block - the last tool line, the answer clamped to six
lines at a different type size, and a "N tool lines folded · open for the whole turn" footer - drawn for a turn that
had been showing when the next one was sent. The same state read as a sentence or as a block depending on how it
got there. The block, the footer, the `turnCompact` book that marked it and the "freeze a snippet" answer in
Settings > Agent cards are all gone; the two answers left there are "minimize it" (the default: the turn folds to
its peek) and "leave as is".

The running turn's peek is untouched: while a turn is live its one line is the tool call it is on (`is-tool`, in the
quieter ink), because "what it is doing" is the only thing a closed running turn can honestly say.

Two proofs, and the second is the row's acceptance test:

```
node tools/verify-turn-peek.mjs --shots <dir>                    # this checkout: RESULT: ALL PASS
node tools/verify-turn-peek.mjs --root <archive of origin/main>  # the base: the equality FAILS there
```

`tools/verify-turn-peek.mjs` drives a real panel with a dead gateway and four turns in one thread, captures a
never-opened turn's markup, opens it and closes it again two ways (a second click on the head, and the page's own
previous-turn rule), and asserts the markup is **byte for byte** what the never-opened turn drew - plus one
`.turn-peek`, no `.turn-compact`, one line tall, clamped with an ellipsis, and the running turn's tool peek intact.
`test/turn-closed-form.test.js` is the fast half: the same equality on the renderer's own string, and source gates
that no compact builder, rule, book or setting answer is left to draw a second shape.

## The proof

`tools/verify-turn-fold.mjs` drives a throwaway panel with a dead gateway and seven settled turns in one thread, opens
the rail the way the panel remembers it, and clicks the real arrows and turn heads. It asserts the drawn card:
the newest page with its newest turn open; up landing on `1–2 / 7` and folding turns 3–7; down landing back with
**every** turn folded; starring turn 7 adding a folded pin and opening nothing; the pin opening on a click and staying
open through both directions while the pages it passes fold; and a second click closing it. Two more steps hold this
rule: a wake landing an eighth turn (origin `assistant-wake`, through the page's own `updateJob`, the function every
`job` frame calls) stays folded with its peek and opens on a click; and the reader's own send (a real click in the box,
a typed sentence, a real Enter, the POST answered with one job record whose origin is null) lands open on the newest
page with every older turn folded.

```
node tools/verify-turn-fold.mjs --shots <dir>                    # this checkout: RESULT: ALL PASS (33 checks)
node tools/verify-turn-fold.mjs --root <archive of origin/main>  # the base: RESULT: 4/33 FAILED
```

The base fails on exactly the rule this adds: the wake's turn is open (`open: tkfold8`), it has no peek because it is
drawn open, the page counts it as the turn that moved, and the click meant to open it closes it. The pager checks pass
on both sides, because the gesture was the earlier change and this one only moves which turn a card opens on.

A second browser gate is the tier's own: `tools/verify-tier-fold-agree.mjs` seeds one board thread whose NEWEST turn
is a wake, opens the unattached list the way the reader does, and reads the tier and the card against each other -
the wake folded on the card with its peek, `nextCollapseTier` answering the cards tier, and a real Ctrl+[ then
folding the cards and writing not one turn fold; then the reader's own send (origin null, landed through the page's
`updateJob`) open on its card, the tier answering the turns tier, and a second Ctrl+[ folding every turn and no card.

```
node tools/verify-tier-fold-agree.mjs --shots <dir>                    # this checkout: RESULT: ALL PASS (16 checks)
node tools/verify-tier-fold-agree.mjs --root <archive of origin/main>  # the base: RESULT: 3/16 FAILED
```

The base fails on exactly this rule: with the wake folded on its card, the tier still answers "turns" and the press
writes `tkfold-old:closed, tkfold-woke:closed` over a tier nobody could see, while the cards stay open.

The unit side is `test/turn-fold.test.js` (14 cases: the keys, the defaults, the arithmetic, both directions of the
gesture, the pin's exemption, `reveal`, `foldAll`, `prune`, the wake rule and the one derivation it asks, the tier
and the fold answering both origins the same way, and the one-owner source gates). The wake cases bite: with `isOpen`
put back to `return id === latestId;` the file answers 11 pass / 2 fail, and the same with `ownTurn` forced to true,
so neither half of the rule is untested. The tier case bites too: with `tierHasOpen` put back to
`state.turnOpen.get(turnKey(latest)) !== false` it fails on "so the turns tier is shut, and the press moves up to the
cards".
