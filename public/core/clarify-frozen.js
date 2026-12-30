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
//                  popup's head says "N new - include": that press inserts them through `includeArrivals` below, in
//                  their place and with the reader's scroll held, so seeing one no longer costs a close and a reopen
//                  (queue row 1675). Closing and reopening still works and is still what re-freezes the list.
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
    const keys = new Map();
    rows.forEach((row, i) => {
      index.set(keyOf(row), i);
      // THE ROW'S OWN STORE KEY, indexed beside its group. A question that was RE-ASKED or reopened elsewhere can
      // change the words its group is built from while its stored key (`clarify:<job>:<prompt id>`) stays the same,
      // so the group index alone would read the refreshed row as a NEW card: counted, kept out of the list, and the
      // old copy left stale under it (queue row 1675). This index is what lets the fold find that row and refresh it
      // where it stands.
      const key = String(row?.key || "").trim();
      if (key) keys.set(`k:${key}`, i);
    });
    return { index, keys };
  }

  const keysOf = (row) => {
    const key = String(row?.key || "").trim();
    return key ? ["k:" + key] : [];
  };

  /**
   * Freeze a list as it stands. `rows` is drawn order (newest first) and is what the popup has just painted; `openedAt`
   * is the moment the reader opened it, passed by the caller. Every row is copied, so a store row mutated by a later
   * read cannot move the list behind the freeze's back.
   */
  function freeze(rows = [], { openedAt = 0 } = {}) {
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object").map((r) => ({ ...r }));
    const ix = indexRows(list);
    return {
      rows: list,
      index: ix.index,
      keys: ix.keys,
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
    let index = new Map(prev.index);
    let keys = new Map(prev.keys instanceof Map ? prev.keys : []);
    const arrived = new Map(prev.arrived);
    const tagged = new Set(prev.tagged);
    const skip = except instanceof Set ? except : null;
    const inserted = [];
    const marked = [];
    const refreshed = [];
    const baseline = [];
    const reindex = () => {
      const ix = indexRows(rows);
      index = ix.index;
      keys = ix.keys;
    };

    for (const row of Array.isArray(incoming) ? incoming : []) {
      if (!row || typeof row !== "object") continue;
      const key = keyOf(row);
      let at = index.get(key);
      // THE SAME QUESTION, EDITED ELSEWHERE (queue row 1675). A re-ask or a reopen can change the words a row's group
      // is built from while the row's own store key stays put, so a group miss falls back to the key: the held row is
      // refreshed WHERE IT STANDS rather than counted as a new card with a stale copy left under it.
      if (at == null) {
        for (const k of keysOf(row)) {
          const hit = keys.get(k);
          if (hit != null) {
            at = hit;
            break;
          }
        }
      }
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
        const was = keyOf(held);
        rows[at] = next;
        if (was !== keyOf(next)) {
          index.delete(was);
          index.set(keyOf(next), at);
          refreshed.push(seqOf(next));
        }
        const rowKey = String(next?.key || "").trim();
        if (rowKey) keys.set(`k:${rowKey}`, at);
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
        reindex();
        inserted.push(seqOf(row));
      }
    }

    const topSeq = rows.reduce((n, r) => Math.max(n, seqOf(r)), prev.topSeq);
    const sig = sigOf(rows, arrived.size);
    return {
      state: { rows, index, keys, openedAt: prev.openedAt, topSeq, arrived, tagged, sig },
      inserted,
      arrived: [...arrived.values()].map(seqOf),
      tagged: marked,
      // The seqs a read refreshed IN PLACE because the question came back under a changed group: a row that moved
      // in the store without moving in this list.
      refreshed,
      changed: sig !== prev.sig,
    };
  }

  /**
   * THE READER'S OWN "INCLUDE": every card counted since the open joins the list, in its place, and nothing else
   * moves. The freeze keeps an arrival out of the list on purpose - a question that arrives while the reader is
   * reading must not shove the row under their eyes - but until this existed the only way to see one was to close
   * and reopen, which threw away the reader's place, their fold and their search. This is the deliberate press that
   * inserts them (public/clarify-history.js `clarifyHistoryIncludeNew`), and the caller keeps the reader's scroll
   * position across the repaint so the view does not jump.
   *
   * Order is seq DESCENDING, like every list this popup draws: a batch of arrivals from one read is inserted newest
   * first so the result is the store's own order and not the order the batch happened to be folded in.
   */
  function includeArrivals(state) {
    const prev = state && Array.isArray(state.rows) ? state : freeze([], {});
    let rows = prev.rows.slice();
    const pending = [...(prev.arrived instanceof Map ? prev.arrived.values() : [])].filter((r) => r && typeof r === "object");
    const added = [];
    pending.sort((a, b) => seqOf(b) - seqOf(a) || askedMs(b) - askedMs(a));
    for (const row of pending) {
      // THE SAME QUESTION, BACK AT THE TOP. A row edited or reopened elsewhere arrives with a new seq and often a new
      // group (its words changed), and the copy the reader loaded under it is the SAME question by its stored key.
      // Inserting the new one beside the old would draw it twice, one of them stale: the old copy goes.
      const key = String(row?.key || "").trim();
      if (key) rows = rows.filter((r) => String(r?.key || "").trim() !== key);
      let pos = rows.findIndex((r) => seqOf(r) > 0 && seqOf(r) < seqOf(row));
      if (pos < 0) pos = rows.length;
      rows.splice(pos, 0, { ...row });
      added.push(seqOf(row));
    }
    const ix = indexRows(rows);
    const topSeq = rows.reduce((n, r) => Math.max(n, seqOf(r)), prev.topSeq);
    return {
      state: {
        rows,
        index: ix.index,
        keys: ix.keys,
        openedAt: prev.openedAt,
        topSeq,
        arrived: new Map(),
        tagged: new Set(prev.tagged),
        sig: sigOf(rows, 0),
      },
      added,
    };
  }

  /** How many cards were asked while the list has been open: the "N new - include" control, and nothing else. */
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
    includeArrivals,
    arrivals,
    tagOf,
  };
})(typeof window !== "undefined" ? window : globalThis);
