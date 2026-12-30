// THE OPEN CLARIFY LIST IS FROZEN: while the popup is open its rows do not move.
//
// The popup is drawn from a store that changes under it - a question arrives, a card is answered on its turn, a run
// is stopped and its card is cancelled - and a list that answered every one of those by inserting, removing or
// reordering rows moved the row out from under the reader's eyes and caret. So the list a reader opens is the list
// they read: it accepts NO insertion, NO removal and NO reordering while it is open, and the two facts that would
// have moved it are said where they cannot move anything:
//
//   WHAT ARRIVED   a card asked after the popup opened keeps the row it has in the store - out of this list - and is
//                  counted. The header button's badge counts it too (the popup asks the same read for both), and the
//                  popup's head says "N new since you opened". Closing and reopening is what puts it in the list.
//   WHAT RESOLVED  a row whose card was answered, cancelled or timed out elsewhere keeps its place and its row, and
//                  wears FROZEN_TAG. The row greys honestly - its own state lines still say what happened - but
//                  nothing moves.
//
// AND ONE THING THAT IS NOT A MOVE: a row that was ASKED BEFORE the reader opened belongs in the list even if the
// warm head the popup painted from was a few seconds stale, and so does every older row a deliberate "show all"
// asks for. Those are re-baselined into their place in seq order; they are not arrivals, because nothing arrived
// while the reader was reading.
//
// PURE. No DOM, no fetch and no clock: `openedAt` is passed in by the popup, and the module only compares the rows it
// is handed. public/clarify-history.js reads it by name at paint time (`window.wtClarifyFrozen`), and
// test/clarify-frozen.test.js imports this same file.
(function (root) {
  "use strict";

  /** The line a row wears when its card settled somewhere else while the list was open. */
  const FROZEN_TAG = "answered since you opened";

  const seqOf = (row) => Number(row?.seq) || 0;
  const askedMs = (row) => {
    const t = Date.parse(String(row?.askedAt ?? row?.firstAskedAt ?? ""));
    return Number.isFinite(t) ? t : 0;
  };
  const stateOf = (row) => {
    const C = root.wtClarifyHistory;
    if (C && typeof C.stateOf === "function") return C.stateOf(row);
    const s = String(row?.state || row?.status || "").trim();
    return s === "answered" || s === "replied" || s === "closed" || s === "open" ? s : s ? "closed" : "open";
  };
  const isOpen = (row) => stateOf(row) === "open";

  /**
   * A row's identity across reads. The store collapses asks into ITEMS by `group` (the question and the agent), so a
   * question asked again is one item whose `seq` moved to its newest attempt: matching on the group keeps that item's
   * PLACE, which is the one thing the freeze exists to hold. A row with no group is its own seq.
   */
  function keyOf(row) {
    const group = String(row?.group || "").trim();
    if (group) return `g:${group}`;
    const seq = seqOf(row);
    return seq ? `s:${seq}` : "s:0";
  }

  /**
   * The fields a row is DRAWN from, as a signature: a reconcile that changes none of them changes nothing on screen.
   * A held row is updated IN PLACE by every read, and only a signature change makes the popup repaint - so every part
   * of the row the reader reads belongs here. The question and the labels do (queue row 1667): a re-ask can rewrite a
   * card's question or offer different choices while its seq, state and answer stay put, and the row then kept the old
   * words until the popup was closed and reopened.
   */
  function drawnSig(row) {
    return [
      seqOf(row),
      stateOf(row),
      String(row?.answer ?? ""),
      String(row?.sinceOpened || ""),
      String(row?.closedWhy || ""),
      String(row?.question ?? ""),
      JSON.stringify(Array.isArray(row?.choices) ? row.choices : []),
    ].join("|");
  }
  // The head line counts what arrived, so the count is part of what is drawn: a reconcile that only counted a card
  // still changed the popup, and the caller has to repaint for the line to move.
  const sigOf = (rows, arrived = 0) => `${Array.isArray(rows) ? rows.map(drawnSig).join(",") : ""}|n:${Math.max(0, Number(arrived) || 0)}`;

  function indexRows(rows) {
    const index = new Map();
    rows.forEach((row, i) => index.set(keyOf(row), i));
    return index;
  }

  /**
   * Freeze a list as it stands. `rows` is drawn order (newest first) and is what the popup has just painted; `openedAt`
   * is the moment the reader opened it, passed by the caller. Every row is copied, so a store row mutated by a later
   * read cannot move the list behind the freeze's back.
   */
  function freeze(rows = [], { openedAt = 0 } = {}) {
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object").map((r) => ({ ...r }));
    return {
      rows: list,
      index: indexRows(list),
      openedAt: Number(openedAt) || 0,
      topSeq: list.reduce((n, r) => Math.max(n, seqOf(r)), 0),
      arrived: new Map(), // identity -> the row that arrived after the open and was NOT inserted
      tagged: new Set(), // identities whose row was resolved while open
      sig: sigOf(list, 0),
    };
  }

  /**
   * Fold a read into the frozen list.
   *
   *   row already held     its fields update IN PLACE (same position), and a row that was open and is not any more is
   *                        tagged. `except` names the identities the reader resolved from this popup itself, which
   *                        are never tagged: their row is theirs, not a change they have to be told about.
   *   row not held, OLD    asked at or before `openedAt`, or older than the newest row held: re-baselined into its
   *                        place in seq order. This is the stale warm head, and it is every older row "show all" asks
   *                        for - neither arrived while the reader was reading.
   *   row not held, NEW    asked after the open: counted, kept out of the list, and remembered so a second read of the
   *                        same card counts it once.
   *
   * Nothing is ever removed: a row the read did not carry stays where it is.
   *
   * Returns `{ state, inserted, arrived, tagged, changed }` - `inserted`/`arrived`/`tagged` are the seqs the fold acted
   * on (for a test or a log), and `changed` says whether the drawn rows differ from the ones handed in.
   */
  function reconcile(state, incoming = [], { now = 0, except = null } = {}) {
    void now; // the fold reads no clock: the open's moment is in the state, and arrivals are decided against it
    const prev = state && Array.isArray(state.rows) ? state : freeze([], {});
    const rows = prev.rows.slice();
    const index = new Map(prev.index);
    const arrived = new Map(prev.arrived);
    const tagged = new Set(prev.tagged);
    const skip = except instanceof Set ? except : null;
    const inserted = [];
    const marked = [];
    const baseline = [];

    for (const row of Array.isArray(incoming) ? incoming : []) {
      if (!row || typeof row !== "object") continue;
      const key = keyOf(row);
      const at = index.get(key);
      if (at != null) {
        const held = rows[at];
        const next = { ...held, ...row };
        if (isOpen(held) && !isOpen(next) && !tagged.has(key) && !(skip && skip.has(key))) {
          next.sinceOpened = FROZEN_TAG;
          tagged.add(key);
          marked.push(seqOf(next));
        } else if (tagged.has(key)) {
          // The tag survives every later read: it is a fact about this popup, not about the store's row.
          next.sinceOpened = FROZEN_TAG;
        }
        rows[at] = next;
        index.set(key, at);
        continue;
      }
      const seq = seqOf(row);
      const asked = askedMs(row);
      const existed = (prev.topSeq > 0 && seq > 0 && seq <= prev.topSeq) || (prev.openedAt > 0 && asked > 0 && asked <= prev.openedAt);
      if (existed) baseline.push(row);
      else if (!arrived.has(key)) arrived.set(key, row);
    }

    // Re-baselined rows go into their place in seq order. Newest first, so the first row with a smaller seq is the
    // position; nothing held moves relative to anything else, and the rebuild is over a page, not a store.
    if (baseline.length) {
      baseline.sort((a, b) => seqOf(b) - seqOf(a));
      for (const row of baseline) {
        const key = keyOf(row);
        if (index.has(key)) continue;
        let pos = rows.findIndex((r) => seqOf(r) > 0 && seqOf(r) < seqOf(row));
        if (pos < 0) pos = rows.length;
        rows.splice(pos, 0, { ...row });
        index.clear();
        rows.forEach((r, i) => index.set(keyOf(r), i));
        inserted.push(seqOf(row));
      }
    }

    const topSeq = rows.reduce((n, r) => Math.max(n, seqOf(r)), prev.topSeq);
    const sig = sigOf(rows, arrived.size);
    return {
      state: { rows, index, openedAt: prev.openedAt, topSeq, arrived, tagged, sig },
      inserted,
      arrived: [...arrived.values()].map(seqOf),
      tagged: marked,
      changed: sig !== prev.sig,
    };
  }

  /** How many cards were asked while the list has been open: the "N new since you opened" line, and nothing else. */
  function arrivals(state) {
    return state && state.arrived instanceof Map ? state.arrived.size : 0;
  }

  /** The tag a row wears, or "" - what the row builder draws. */
  function tagOf(row) {
    return String(row?.sinceOpened || "");
  }

  root.wtClarifyFrozen = {
    FROZEN_TAG,
    keyOf,
    freeze,
    reconcile,
    arrivals,
    tagOf,
  };
})(typeof window !== "undefined" ? window : globalThis);
