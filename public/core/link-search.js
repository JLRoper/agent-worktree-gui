// link-search.js - the Links tab's one search rule: a case-insensitive CONTAINS over name, description and url, with
// `*` as a wildcard ANYWHERE in the query.
//
// WHY A MODULE AND NOT A REGEX IN THE PAINTER. The search box is one rule with a test, and the two facts that make it
// surprising are both here: `*` matches any run of characters (including none), and the query is read against all
// three fields of a row - a url fragment is as findable as a word in the name. A rewrite of the painter must not be
// able to change what the box means.
//
// NOTHING IS REGEX-SPECIAL BUT `*`. Every other character is escaped, so a query with `.`, `(`, `[` or `+` searches
// for that character rather than for a pattern, and a pasted url with `?` and `&` is searchable as it reads.
//
// Published on globalThis as `wtLinkSearch`; loaded as a classic script by public/index.html before assistant.js and
// imported by test/link-search.test.js (the same load contract public/core/link-kind.js has).
(function (root) {
  "use strict";

  // The three fields a query reads. `name` is the registry's word; `title` is the legacy spelling of the same field, so
  // a document read from an older shape still matches.
  const FIELDS = ["name", "title", "description", "url"];

  const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // The compiled query, or null for "no query" (everything matches). `*` is the only wildcard; a query of `*` alone is
  // an empty pattern and matches every row, which is what a reader typing it means.
  function patternFor(query) {
    const raw = String(query == null ? "" : query).trim();
    if (!raw) return null;
    const parts = raw.split("*").map(escapeRegExp);
    return new RegExp(parts.join(".*"), "i");
  }

  function matches(text, query) {
    const re = query instanceof RegExp ? query : patternFor(query);
    if (!re) return true;
    return re.test(String(text == null ? "" : text));
  }

  // A row matches when ANY of its fields does. A row with no description cannot match a query only the description
  // could have answered, which is the honest reading of "contains over name, description and url".
  function rowMatches(link, query) {
    const re = query instanceof RegExp ? query : patternFor(query);
    if (!re) return true;
    if (!link || typeof link !== "object") return false;
    return FIELDS.some((field) => re.test(String(link[field] == null ? "" : link[field])));
  }

  function filterLinks(list, query) {
    const re = patternFor(query);
    const rows = Array.isArray(list) ? list : [];
    if (!re) return rows.slice();
    return rows.filter((link) => rowMatches(link, re));
  }

  // The sentence the pane draws when the narrowing left nothing, and "" when it did. It says WHICH narrowing did it,
  // because "no results" over a board with links in it reads as an empty registry rather than as a query that missed.
  function emptySentence({ query = "", filterTitle = "", total = 0 } = {}) {
    const q = String(query || "").trim();
    const title = String(filterTitle || "").trim();
    const has = total > 0;
    if (q && title) return has ? `no link filed under ${title} matches "${q}"` : `no link matches "${q}" in ${title}`;
    if (q) return `no link matches "${q}"`;
    if (title) return `no link is filed under ${title}`;
    return "";
  }

  root.wtLinkSearch = { FIELDS, escapeRegExp, patternFor, matches, rowMatches, filterLinks, emptySentence };
})(globalThis);
