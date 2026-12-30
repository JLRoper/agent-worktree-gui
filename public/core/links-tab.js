// links-tab.js - the Links tab's small rules that are NOT painting: what a chip press means, what the count line says,
// and the order the rows are drawn in. All are pure and all have a test, because each one is easy to get subtly wrong
// in the painter.
//
// THE CHIP PRESS IS A TWO-STEP. The first press FILTERS the tab to that initiative. A second press on the same chip,
// while the tab is already filtered to it, OPENS that initiative's own pane - the chip is one fact about the row, the
// pane is the piece of work behind it, so the press is the shortest walk from a reference to its initiative. A press
// on a DIFFERENT chip is the first press again: it filters to that one and opens nothing.
//
// THE COUNT IS A RESULT COUNT, not a total: "12 of 40 links" while anything narrows the list, "40 links" at rest. The
// empty sentence itself lives in public/core/link-search.js, beside the matcher that produced the zero.
//
// THE ORDER IS THE MODE'S, and the mode is the PANEL's, never the page's: `edited` reads each row's newest change
// (`updatedAt`), `created` reads the instant it was filed (`createdAt`), both newest first. A row that carries only one
// of the two stamps falls back to it, and two rows stamped in the same millisecond fall to the name then the id, so a
// reload cannot shuffle them. The default is `edited`, which is the order the registry has always answered in; the mode
// itself lives in config.json (lib/link-view-order.js) and arrives in `state.settings.linksSort`, so a reload reads
// the reader's choice back instead of a URL hack or a page-local guess.
//
// Published on globalThis as `wtLinksTab`; loaded as a classic script by public/index.html before assistant.js and
// imported by test/links-tab-rule.test.js.
(function (root) {
  "use strict";

  const SORT_MODES = ["edited", "created"];
  const SORT_DEFAULT = "edited";
  // The two rows the control draws: the id it writes, the label it prints and the sentence its tooltip carries.
  const SORT_INFO = [
    { id: "edited", label: "edited", hint: "newest change first - the reference the reader touched last is at the top" },
    { id: "created", label: "created", hint: "newest filed first - the order the references were added, whatever has been amended since" },
  ];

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

  // A stored or posted value as one of the two orders. Anything else is the default, never a thrown error, so a page
  // whose snapshot predates this key (or carries a value a later build invented) draws the registry's own order.
  function sortModeOf(value) {
    const id = String(value == null ? "" : value)
      .trim()
      .toLowerCase();
    return SORT_MODES.includes(id) ? id : SORT_DEFAULT;
  }

  // The instant a row is ordered by, under one mode. The other stamp is the fallback, because a record folded from a
  // legacy file may carry only one of them and a row with no instant at all is still a row: it sorts last, never throws.
  function sortStamp(link, mode) {
    const created = mode === "created";
    const primary = created ? link && link.createdAt : link && link.updatedAt;
    const other = created ? link && link.updatedAt : link && link.createdAt;
    return String(primary || other || "");
  }

  // NEWEST FIRST under `mode` (edited = updatedAt, created = createdAt), ties broken by name then id so the order is
  // total and a reload draws the same list. A copy is returned: the read's own array is the pane's memo, not scratch.
  function sortLinks(list, mode) {
    const id = sortModeOf(mode);
    return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
      const byStamp = sortStamp(b, id).localeCompare(sortStamp(a, id));
      if (byStamp) return byStamp;
      const byName = String((a && a.name) || "").localeCompare(String((b && b.name) || ""));
      if (byName) return byName;
      return String((a && a.id) || "").localeCompare(String((b && b.id) || ""));
    });
  }

  root.wtLinksTab = { chipPress, countLine, filterTitle, sortLinks, sortModeOf, SORT_MODES, SORT_DEFAULT, SORT_INFO };
})(globalThis);
