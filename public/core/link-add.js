// link-add.js - the Links Add form's open book, and the one count a minimized initiative card carries.
//
// WHY THIS IS A MODULE AND NOT TWO LINES IN assistant.js. The Add form is a DISCLOSURE, and a disclosure has rules a
// repaint must not lose: it is closed until the reader presses Add in the Links head, the title is the thing the press
// asks for (the caret lands in it, not in the first field by accident), a second press closes it, and a save closes it
// again - the link is filed, the form has done its job, and leaving it open asks for a second link nobody pressed for.
// The minimized card carries the same section's count, so a reader who has folded the card can still see how many
// references the work keeps. Both are pure facts over the record and a list of ids; assistant.js draws what they say.
//
// The book is an ARRAY of the OPEN initiative ids. `press` returns a NEW array, never the one it was given, so a
// repaint that reads it cannot see a half-written state. Ids are compared as strings because the route answers them
// as strings while a hand-written fixture may carry a number.
//
// Published on globalThis as `wtLinkAdd`; loaded as a classic script by public/index.html before assistant.js (the
// same load contract public/core/link-kind.js and public/core/initiative-fold.js have) and imported by
// test/link-add.test.js.
(function (root) {
  "use strict";

  const keyOf = (id) => String(id == null ? "" : id);
  const listOf = (ids) => (Array.isArray(ids) ? ids : []).map(keyOf);

  /** Is this initiative's Add form open? */
  function isOpen(ids, id) {
    return listOf(ids).includes(keyOf(id));
  }

  /**
   * The Links head's Add press, as one transition.
   *
   *   closed -> open, and the caller focuses the title (`focus` is the id)
   *   open   -> closed, and the caller focuses nothing (`focus` is "")
   *
   * The draft is NOT in this book: assistant.js keeps it per initiative, so closing and reopening the form keeps what
   * the reader typed, and the module stays a fact about which form is drawn.
   */
  function press(ids, id) {
    const key = keyOf(id);
    const list = listOf(ids);
    if (!key) return { ids: list, focus: "" };
    if (list.includes(key)) return { ids: list.filter((x) => x !== key), focus: "" };
    return { ids: [...list, key], focus: key };
  }

  /** A save's own answer: the form is not drawn again until the next Add press. */
  function close(ids, id) {
    const key = keyOf(id);
    return listOf(ids).filter((x) => x !== key);
  }

  // THE COUNT, from the record the card was drawn from. The route answers `linkCount` on every initiative; a record
  // that carries only its `links` array (a fixture, or a document written before the count existed) counts that. A
  // value that is not a finite number counts as zero rather than as `NaN` in the row.
  function linkCount(init) {
    const n = Number(init && init.linkCount);
    if (Number.isFinite(n)) return Math.max(0, Math.floor(n));
    return Array.isArray(init && init.links) ? init.links.length : 0;
  }

  /**
   * The chip the minimized card's counts row adds. It is drawn at zero too, like the three counts beside it: a row
   * that grew a chip the moment the first link was filed would shift sideways under the reader.
   */
  function cardChip(init) {
    const n = linkCount(init);
    const files = `${n} link${n === 1 ? "" : "s"}`;
    return {
      n,
      zero: n === 0,
      text: files,
      title: n
        ? `${files} filed on this initiative - unfold the card to read them, or press Add in its Links head to file one more`
        : "no links filed on this initiative yet - unfold the card and press Add in its Links head",
    };
  }

  root.wtLinkAdd = { isOpen, press, close, linkCount, cardChip };
})(globalThis);
