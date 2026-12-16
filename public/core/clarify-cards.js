// The clarify CARDS, as one list both surfaces read: which questions the store still holds open, and which of
// them a turn has already drawn.
//
// WHY THIS FILE EXISTS. The popup lists from the persisted clarify store; the console draws from the job records.
// Two sources, and they can disagree: a card can be listed while its turn holds no question for it (the turn was
// trimmed by a restart, the run asked two questions and the job keeps only the last, or a settle left both
// `question` and `questionDone` on the turn). The reader then sees a card he can never answer. These functions
// decide, from ONE list, whether a card has a drawn home on the turns in front of the reader, so the renderer can
// draw every card the store holds exactly once.
//
// PURE. No DOM, no clock, no fetch: the popup (public/clarify-history.js) owns the read and the console
// (public/board/conversation.js) calls these per card. Node tests import this same file.
(function (root) {
  "use strict";

  // A card's identity is the gateway's prompt id, with the stored key as the fallback for a record from a build
  // that kept no id. Both surfaces key on this, so the same card is one card everywhere.
  //
  // THE SAME VALUE HAS TWO FORMS ON DISK. A store row carries the gateway's prompt id in `requestId`; a turn's
  // closed record written before this build carries it only as the third segment of its key,
  // `clarify:<job>:<prompt id>` (lib/jobs.js `closeQuestion` now writes the field as well). Reading the field
  // first and that segment second makes both forms one string, which is what lets the fold below match a store
  // copy against the turn that drew it.
  function idOf(card) {
    const requestId = String(card?.requestId || "").trim();
    if (requestId) return requestId;
    const key = String(card?.key || "").trim();
    const parts = key.split(":");
    if (parts.length === 3 && parts[0] === "clarify" && parts[2].trim()) return parts[2].trim();
    return key;
  }

  const stateOf = (card) => {
    const C = root.wtClarifyHistory;
    if (C && typeof C.stateOf === "function") return C.stateOf(card);
    return String(card?.state || card?.status || "").trim();
  };

  /** The store's open cards, each carrying its id. Never a closed or answered row. */
  function openCards(items) {
    return (Array.isArray(items) ? items : [])
      .filter((it) => it && typeof it === "object" && stateOf(it) === "open")
      .map((it) => ({ ...it, cardId: idOf(it) }))
      .filter((it) => it.cardId);
  }

  /**
   * The card ids a turn list already draws. A turn draws its question in exactly two shapes:
   *   `question` alone       questionPrompt draws the live box, or questionEnded for a turn that ended
   *   `questionDone` alone   questionAnswered draws the answer line or the closed trace
   * A turn carrying BOTH draws NEITHER (`questionPrompt` returns nothing once done is set, and
   * `questionAnswered` returns nothing while the question is there), so that hole is counted as undrawn and the
   * store copy keeps being drawn for it.
   *
   * WHICH RECORD WINS: the TURN record. It carries what the reader saw (the question, its choices, the cut
   * count), and the store row is the same question by the same key and prompt id. So the turn's identity goes
   * into the set and the store copy, matched on it here, is suppressed. A genuinely different prompt id is a
   * different question and is never hidden: the match is by identity, never by turn id alone.
   */
  function drawnIds(turns) {
    const out = new Set();
    for (const t of Array.isArray(turns) ? turns : []) {
      const q = t && t.question;
      const done = t && t.questionDone;
      const record = q && !done ? q : !q && done ? done : null;
      if (!record) continue;
      const id = idOf(record);
      if (id) out.add(id);
    }
    return out;
  }

  /** The open cards no turn in this card draws: each needs its own block, or it is answerable nowhere. */
  function unplaced(items, turns) {
    const drawn = drawnIds(turns);
    return openCards(items).filter((it) => !drawn.has(it.cardId));
  }

  /**
   * What a card with no drawn home calls the turn it belongs to. A turn still on the board is named by its place
   * in the thread (`turn 3`); one the board no longer holds is named by its id and said to be gone, because the
   * reader can still be told where it came from.
   */
  function turnLabel(card, turns) {
    const id = String(card?.jobId || "").trim();
    const list = Array.isArray(turns) ? turns : [];
    const at = id ? list.findIndex((t) => String(t?.id || "") === id) : -1;
    if (at >= 0) return `turn ${at + 1} of this thread`;
    return id ? `turn ${id} is no longer on this board` : "the turn that asked this is no longer on this board";
  }

  /** True when this card's own turn is on the board (whether or not that turn drew it). */
  function hasTurn(card, turns) {
    const id = String(card?.jobId || "").trim();
    return Boolean(id) && (Array.isArray(turns) ? turns : []).some((t) => String(t?.id || "") === id);
  }

  /**
   * WHERE EACH STORE CARD IS DRAWN, by the turn it names. The fold above answers "does a turn already draw this
   * card"; this answers "which turn block does a card the fold left unplaced belong to".
   *
   * THE TURN IS NAMED BY jobId, not by the prompt id. Both records carry the asking turn's id (the store row writes
   * it at the ask, `questionDone` keeps it), so a card whose turn is ON THE PAGE is placed in that turn even when the
   * page's own copy of the turn lost the ask - a job record restored from disk carries `questionDone` and not
   * `question` (lib/jobs/persist.js), and a copy the page has not refreshed yet carries neither. The fallback box at
   * the top of the console was only ever for a card whose turn is NOT on the board: a turn trimmed by a restart, a
   * turn the reader's card no longer holds. Drawing such a card in its own turn is what the reader asked for.
   *
   * Returns `{ placed, gone }`: `placed` is turnId -> the cards that turn draws, `gone` is every card no turn on the
   * board holds (the top box, with the turn named as gone).
   */
  function byTurn(cards, turns) {
    const onBoard = new Map();
    for (const t of Array.isArray(turns) ? turns : []) {
      const id = String(t?.id || "").trim();
      if (id) onBoard.set(id, t);
    }
    const placed = new Map();
    const gone = [];
    for (const c of Array.isArray(cards) ? cards : []) {
      if (!c || typeof c !== "object") continue;
      const id = String(c.jobId || "").trim();
      if (!id || !onBoard.has(id)) {
        gone.push(c);
        continue;
      }
      const list = placed.get(id) || [];
      list.push(c);
      placed.set(id, list);
    }
    return { placed, gone };
  }

  root.wtClarifyCards = { idOf, openCards, drawnIds, unplaced, turnLabel, hasTurn, byTurn };
})(typeof window !== "undefined" ? window : globalThis);
