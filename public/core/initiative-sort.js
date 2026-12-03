// initiative-sort.js - the order the Initiatives tab DRAWS: pins first, then the order in force.
//
// WHY A MODULE. The recency view has four rules with a wrong answer each that still looks right:
//
//   1. THE SORT RUNS ON ENTRY ONLY. A list that re-sorts on every paint moves cards under the reader's hand (a
//      task settling is enough to send a card to the top), so the pane records the entry order once and this module
//      REPLAYS it on every paint (`hold`). `enter` is the one function that sorts.
//   2. A PIN IS A FLAG WITH ITS OWN PLACE, never a move to the top of the stored order. `pinned` and `pinOrder` are
//      read here, the record's `order` is never touched, so unpinning returns the card to the place it held - the
//      entry order still names it, and `hold` puts it back there.
//   3. THE PINNED BLOCK KEEPS ITS OWN ORDER, the order the reader pinned them in. A pinned card never reorders.
//   4. IT COMPOSES WITH THE FILTER AND THE PAGER. The pane hands this module the list it has already narrowed, so a
//      search or a tag filter keeps pins first inside its own result and pages that result from page one; the pager
//      (public/core/initiative-pages.js) is then a slice of what this module answered.
//
// THE TIMESTAMP IS STORED, NOT DERIVED. `lastChangedAt` is written by the store on every modification (a description
// or tag edit, a link added or removed, a task or tree joining or leaving), and a task's STATE change never writes it.
// This module only reads it, with `updatedAt` and then `createdAt` as the fallback for a record written before the
// field existed - a deterministic fallback from the file, never a scan of the queue, so two panes agree.
//
// Published on globalThis as `wtInitiativeSort`; loaded as a classic script by public/index.html before assistant.js
// and imported by test/initiative-sort.test.js, the same load contract public/core/initiative-pages.js has.
(function (root) {
  "use strict";

  // THE TWO ORDERS. `position` is the reader's arrangement - the stored 1..n order the arrows write; `recency` is the
  // one the tab enters on, newest modification first. The labels are the header switch's words and the mode line's.
  const MODES = [
    {
      id: "recency",
      label: "by last change",
      hint: "cards sort when the tab is entered, newest modification first - a card on screen never reorders, and the arrows switch the list to by position",
    },
    {
      id: "position",
      label: "by position",
      hint: "the order the arrows set, drawn as stored - nothing sorts on entry, and a card changed elsewhere keeps its place",
    },
  ];
  const DEFAULT_MODE = "recency";
  const MODE_IDS = MODES.map((m) => m.id);

  // A stored or posted mode as one of the two. Anything else is the default, never a thrown error: the setting is a
  // hand-editable config key, and a typo must not take the tab's list down.
  function modeOf(value) {
    const id = String(value ?? "")
      .trim()
      .toLowerCase();
    return MODE_IDS.includes(id) ? id : DEFAULT_MODE;
  }

  function modeInfo(value) {
    const id = modeOf(value);
    return MODES.find((m) => m.id === id) || MODES[0];
  }

  // WHEN THE WORK LAST CHANGED, as the record stores it. `updatedAt` and `createdAt` are the fallback for a record
  // written before the field existed; nothing here reads a queue, a wave or a link registry, which is what keeps a
  // task's state change from moving a card.
  const stampOf = (init) => String(init?.lastChangedAt || init?.updatedAt || init?.createdAt || "");

  const isPinned = (init) => init?.pinned === true;
  const pinPlaceOf = (init) => {
    if (!isPinned(init)) return null;
    const n = Number(init?.pinOrder);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const orderOf = (init) => {
    const n = Number(init?.order);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const idOf = (init) => String(init?.id ?? "");

  // THE RECENCY RULE: newest change first. A tie (a store imported in one write) falls to the stored position, then
  // to the id, so the answer is stable between two reads of the same file.
  function byLastChange(list) {
    return list.slice().sort((a, b) => {
      const left = stampOf(b);
      const right = stampOf(a);
      if (left !== right) return left < right ? -1 : 1;
      const ao = orderOf(a);
      const bo = orderOf(b);
      if (ao != null && bo != null && ao !== bo) return ao - bo;
      if (ao != null && bo == null) return -1;
      if (ao == null && bo != null) return 1;
      return idOf(a).localeCompare(idOf(b));
    });
  }

  // THE PINNED BLOCK: the order the reader pinned them in. A pinned record with no stored number (a hand edit) sits
  // after the numbered ones, newest change first, rather than being dropped from the block.
  function pinnedBlock(list) {
    return list
      .filter(isPinned)
      .sort((a, b) => {
        const ap = pinPlaceOf(a);
        const bp = pinPlaceOf(b);
        if (ap != null && bp != null && ap !== bp) return ap - bp;
        if (ap != null && bp == null) return -1;
        if (ap == null && bp != null) return 1;
        const left = stampOf(b);
        const right = stampOf(a);
        if (left !== right) return left < right ? -1 : 1;
        return idOf(a).localeCompare(idOf(b));
      });
  }

  // THE ENTRY ORDER. Pins first, in their own order, then every unpinned card by last change. This is the ONE call
  // that sorts on the tab's behalf; the pane makes it when the tab is entered and replays the ids afterwards.
  function enter(list) {
    const all = Array.isArray(list) ? list : [];
    return [...pinnedBlock(all), ...byLastChange(all.filter((i) => !isPinned(i)))];
  }

  // THE ENTRY ORDER AS IDS, which is what the pane holds across a repaint. A record's id is the key a card keeps
  // through a poll, an edit, a pin and an unpin; its object identity is not.
  function entryIds(list) {
    return enter(list).map(idOf);
  }

  // REPLAY THE ENTRY ORDER. Pins still draw first (live flags: a card pinned since entry joins the block), and the
  // rest keep the sequence `ids` recorded. Two things are not in that sequence:
  //   * an id that was never there when the tab was entered (a card created since) - it goes to the TOP of the
  //     unpinned run, newest first, because the reader just made it and no card already on screen moves for it;
  //   * a card whose id the sequence names but which has since been archived - it is not in `list` at all.
  // A card UNPINNED since entry is still in the sequence, which is exactly why it returns to its own place.
  function hold(list, ids) {
    const all = Array.isArray(list) ? list : [];
    const pinned = pinnedBlock(all);
    const rest = all.filter((i) => !isPinned(i));
    const byId = new Map(rest.map((i) => [idOf(i), i]));
    const held = new Map();
    for (const id of Array.isArray(ids) ? ids : []) {
      const key = String(id ?? "");
      if (key && !held.has(key)) held.set(key, true);
    }
    const fresh = byLastChange(rest.filter((i) => !held.has(idOf(i))));
    const out = [];
    const seen = new Set();
    for (const rec of fresh) {
      out.push(rec);
      seen.add(idOf(rec));
    }
    for (const id of Array.isArray(ids) ? ids : []) {
      const key = String(id ?? "");
      const rec = byId.get(key);
      if (!rec || seen.has(key)) continue;
      out.push(rec);
      seen.add(key);
    }
    // A card the sequence never named and `fresh` did not catch cannot exist; the guard keeps that true if the shape
    // of `ids` ever changes, rather than dropping a card out of the list.
    for (const rec of byLastChange(rest)) if (!seen.has(idOf(rec))) out.push(rec);
    return [...pinned, ...out];
  }

  // THE COMPOSITION THE PAINTER CALLS. `position` is the store's own order with pins lifted out; `recency` is the
  // held entry order with pins lifted out. Either way the pinned block is first, which is the reader's rule for both.
  function compose({ list, mode, ids } = {}) {
    const all = Array.isArray(list) ? list : [];
    if (modeOf(mode) === "position") return [...pinnedBlock(all), ...all.filter((i) => !isPinned(i))];
    return hold(all, ids);
  }

  root.wtInitiativeSort = { MODES, DEFAULT_MODE, MODE_IDS, modeOf, modeInfo, stampOf, isPinned, pinPlaceOf, byLastChange, pinnedBlock, enter, entryIds, hold, compose };
})(globalThis);
