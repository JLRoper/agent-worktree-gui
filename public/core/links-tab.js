// links-tab.js - the Links tab's two small rules that are NOT painting: what a chip press means, and what the count
// line says. Both are pure and both have a test, because both are easy to get subtly wrong in the painter.
//
// THE CHIP PRESS IS A TWO-STEP. The first press FILTERS the tab to that initiative. A second press on the same chip,
// while the tab is already filtered to it, OPENS that initiative's own pane - the chip is one fact about the row, the
// pane is the piece of work behind it, so the press is the shortest walk from a reference to its initiative. A press
// on a DIFFERENT chip is the first press again: it filters to that one and opens nothing.
//
// THE COUNT IS A RESULT COUNT, not a total: "12 of 40 links" while anything narrows the list, "40 links" at rest. The
// empty sentence itself lives in public/core/link-search.js, beside the matcher that produced the zero.
//
// Published on globalThis as `wtLinksTab`; loaded as a classic script by public/index.html before assistant.js and
// imported by test/links-tab-rule.test.js.
(function (root) {
  "use strict";

  // `filter` is the initiative id the tab is narrowed to ("" for none). The answer is the next filter and the id to
  // open ("" for none): the painter writes the filter, repaints, and only then walks the reader to the pane.
  function chipPress({ filter = "" } = {}, initiativeId) {
    const want = String(initiativeId == null ? "" : initiativeId).trim();
    const now = String(filter == null ? "" : filter).trim();
    if (!want) return { filter: now, open: "" };
    if (now === want) return { filter: now, open: want };
    return { filter: want, open: "" };
  }

  // The line beside the search box. `shown` is what the list draws, `total` is the list before the query and the
  // filter, and `narrowed` says whether either is on. A total of zero is its own answer, never "0 of 0".
  function countLine({ shown = 0, total = 0, narrowed = false } = {}) {
    const n = Math.max(0, Number(shown) || 0);
    const all = Math.max(0, Number(total) || 0);
    if (!narrowed) return `${all} link${all === 1 ? "" : "s"}`;
    return `${n} of ${all} link${all === 1 ? "" : "s"}`;
  }

  // The initiative a filter names, for the sentence and the chip's own label. An id the current read does not know
  // (an initiative archived and then removed by hand) reads as no filter rather than as a chip nobody can explain.
  function filterTitle(initiatives, id) {
    const want = String(id == null ? "" : id).trim();
    if (!want) return "";
    const list = Array.isArray(initiatives) ? initiatives : [];
    const found = list.find((init) => String(init && init.id) === want);
    return found ? String(found.title || "") : "";
  }

  root.wtLinksTab = { chipPress, countLine, filterTitle };
})(globalThis);
