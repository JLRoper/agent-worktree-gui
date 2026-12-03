// initiative-pages.js - the Initiatives tab's page arithmetic: ten cards a page, over the list the pane is DRAWING.
//
// WHY A MODULE. The page number, its slice and its range are four numbers with a wrong answer each that still looks
// right: a page counted over the whole store instead of the filtered set (so a search of 3 cards says "page 2 of 3"),
// a page 0 on an empty list, a last page that overruns its own length, and a range that reads "21-40 of 39". They are
// pure answers here, imported by test/initiative-pages.test.js and called by public/assistant.js.
//
// THE FILTER IS THE CALLER'S. This module never reads a tag, a query or an initiative: the pane hands it the array it
// has already narrowed (the search, the tag filter, the active/archived view), so a filtered list pages its own results
// and this rule cannot quietly grow a second opinion about what is visible.
//
// Published on globalThis as `wtInitiativePages`; loaded as a classic script by public/index.html before assistant.js
// and imported by test/initiative-pages.test.js, the same load contract public/core/link-search.js has.
(function (root) {
  "use strict";

  // Ten cards a page (row 888). It is exported rather than typed into the painter, so the pager's words and the slice
  // cannot disagree about the page size.
  const PAGE_SIZE = 10;

  const sizeOf = (perPage) => {
    const n = Math.floor(Number(perPage));
    return n > 0 ? n : PAGE_SIZE;
  };
  const countOf = (total) => Math.max(0, Math.floor(Number(total) || 0));

  // HOW MANY PAGES a list of `total` cards needs. An empty list still has ONE page: it is the page the reader is on
  // while the empty block says why, and a zero here would draw "page 1 of 0" or divide the binder by nothing.
  function pageCount(total, perPage = PAGE_SIZE) {
    return Math.max(1, Math.ceil(countOf(total) / sizeOf(perPage)));
  }

  // THE PAGE A CLAMPED NUMBER NAMES. A pager that outlives its list (a poll that archived three cards, a search that
  // narrowed 24 to 8) is pulled back to the last page the list has rather than drawing a page that does not exist.
  function clampPage(page, total, perPage = PAGE_SIZE) {
    const n = Math.floor(Number(page));
    const want = Number.isFinite(n) && n > 0 ? n : 1;
    return Math.min(want, pageCount(total, perPage));
  }

  // THE PAGE A ZERO-BASED INDEX FALLS ON. `-1` (an id the filtered list does not hold) answers page 1: the caller has
  // no page to point at, and page 1 is the one that always exists.
  function pageOf(index, perPage = PAGE_SIZE) {
    const i = Math.floor(Number(index));
    if (!Number.isFinite(i) || i < 0) return 1;
    return Math.floor(i / sizeOf(perPage)) + 1;
  }

  // THE 1-BASED RANGE the page draws, both ends inclusive. An empty list answers 0-0 rather than 1-0, because the
  // sentence beside a pager is read as a range only when there are cards.
  function pageRange(page, total, perPage = PAGE_SIZE) {
    const n = countOf(total);
    const size = sizeOf(perPage);
    if (!n) return { from: 0, to: 0 };
    const at = clampPage(page, n, size);
    const from = (at - 1) * size + 1;
    return { from, to: Math.min(n, from + size - 1) };
  }

  // THE CARDS OF ONE PAGE, in the list's own order. Anything that is not an array is an empty list, which is the same
  // answer the read gives a document with no initiatives.
  function pageSlice(items, page, perPage = PAGE_SIZE) {
    const list = Array.isArray(items) ? items : [];
    const { from, to } = pageRange(page, list.length, perPage);
    return to ? list.slice(from - 1, to) : [];
  }

  root.wtInitiativePages = { PAGE_SIZE, pageCount, clampPage, pageOf, pageRange, pageSlice };
})(globalThis);
