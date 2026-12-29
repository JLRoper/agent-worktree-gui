// link-search.js - the board's ONE search rule: a query is a list of TERMS, a space between them means AND, every
// term is a case-insensitive SUBSTRING of one of the caller's fields, and a double quoted phrase is one term with
// its space kept.
//
// WHY A MODULE AND NOT A REGEX IN EACH PAINTER. Three boxes in the assistant panel ask the same question - the
// assistant's turn search, the Initiatives tab and the Links tab - and a rewrite of any one painter must not be able
// to change what a word means. The parser (`parseQuery`) and the matcher (`rowMatches`, `filterRows`) live
// here, the two tabs name their own fields, and lib/assistant/search.js calls the same two functions on the
// server, so a hit cannot mean one thing in one box and another somewhere else.
//
// THE LINKS TAB'S FIELDS CARRY THE TAGS. `tagWords` is the read's own line of every tag ident and name a row carries -
// its OWN tags and the ones it INHERITS from an initiative - so one search finds a link by a tag whichever side the
// tag was created on, and by both kinds at once (queue row 1580).
//
// THE RULE, once:
//
//   1. A SPACE MEANS AND. `wave delete` finds only a row that holds BOTH words, each anywhere in any of the
//      caller's fields. Two words therefore match FEWER rows than one, never more.
//   2. EVERY TERM IS A SUBSTRING, CASE-INSENSITIVE. The wildcard on each side of a term is implicit: a term's
//      pattern is unanchored, so it matches inside a longer run of characters rather than a whole field.
//   3. DOUBLE QUOTES KEEP A SPACE INSIDE ONE TERM. `"delete wave"` is one term and matches only where the two
//      words are adjacent. An UNBALANCED quote takes the rest of the query as one term rather than dropping it.
//   4. EMPTY TERMS COLLAPSE, so doubled spaces are one separator and a query of only spaces has no terms. No
//      terms is no narrowing, and every row shows.
//   5. A TYPED `*` IS REDUNDANT, NOT SPECIAL: it spans any run of characters, which is already what a term does
//      at its own two ends. A term of stars alone has nothing to match and is dropped.
//   6. NOTHING ELSE IS REGEX-SPECIAL. `.`, `(`, `[`, `?`, `+` and `&` are escaped, so a pasted url is searchable
//      as it reads and a query for `[` is a bracket rather than a throw.
//
// Published on globalThis as `wtLinkSearch`; loaded as a classic script by public/index.html before assistant.js
// and imported by the tests and by lib/assistant/search.js (the same load contract public/core/link-kind.js has).
(function (root) {
  "use strict";

  // The fields a link row can be found by. `name` is the registry's word; `title` is the legacy spelling of the
  // same field, so a document read from an older shape still matches. `tagWords` is the read's line of the row's own
  // AND inherited tags, so a tag finds its links either way.
  const FIELDS = ["name", "title", "description", "url", "tagWords"];

  const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // One term as a pattern FRAGMENT: every character literal except `*`, which spans any run. No anchors and no
  // surrounding wildcards are written, because an unanchored `.test` already answers "anywhere in this text": the
  // wildcard on each side of a term is the absence of an anchor, not two characters of source.
  function termSource(term) {
    return String(term)
      .split("*")
      .map(escapeRegExp)
      .join("[\\s\\S]*");
  }

  // THE PARSER. `text` is the query trimmed, `terms` are the folded words to require (trimmed, deduped, lowercased
  // once), `patterns` are their compiled patterns (one each, so a row of five fields is not recompiled per row), and
  // `re` matches ANY one term, which is what a highlight or an excerpt window needs. `re` is null when there are no
  // terms: no terms is no narrowing.
  function parseQuery(query) {
    const text = String(query == null ? "" : query).trim();
    const terms = [];
    const seen = new Set();
    let term = "";
    let quoted = false;
    let touched = false;
    const push = () => {
      const word = term.trim().toLowerCase();
      term = "";
      touched = false;
      // A term of stars alone has nothing to match, and an empty one is a doubled space or a pair of quotes.
      if (!word || /^\*+$/.test(word)) return;
      if (seen.has(word)) return;
      seen.add(word);
      terms.push(word);
    };
    for (const ch of text) {
      if (ch === '"') {
        // Quotes delimit rather than search: toggling here is what keeps a space inside the phrase, and an
        // unbalanced quote simply runs to the end of the query as one term.
        quoted = !quoted;
        touched = true;
        continue;
      }
      if (!quoted && /\s/.test(ch)) {
        if (touched || term) push();
        continue;
      }
      term += ch;
      touched = true;
    }
    push();
    const patterns = terms.map((word) => new RegExp(termSource(word)));
    const re = !terms.length ? null : patterns.length === 1 ? patterns[0] : new RegExp(terms.map(termSource).join("|"));
    return { text, terms, patterns, re };
  }

  const isParsed = (q) => Boolean(q && typeof q === "object" && Array.isArray(q.terms) && Array.isArray(q.patterns));

  // The compiled form of a raw query as ONE pattern. A legacy compiler for the callers that ask for one regex over
  // the WHOLE query (public/core/deliver-scopes.js); the boxes this module serves go through `parseQuery`.
  function patternFor(query) {
    const raw = String(query == null ? "" : query).trim();
    if (!raw) return null;
    return new RegExp(termSource(raw), "i");
  }

  // The compiled TERMS as patterns over RAW text: one per term, case-insensitive (the caller's fields are not folded
  // here), every one required. `patternFor` above answers ONE pattern over the whole query, which is what a box that
  // treats a space as a literal needs; this is the form a list uses when a space must mean AND.
  function patternsFor(query) {
    const parsed = parseQuery(query);
    return parsed.terms.map((term) => new RegExp(termSource(term), "i"));
  }

  function matches(text, query) {
    const parsed = isParsed(query) ? query : parseQuery(query);
    if (!parsed.terms.length) return true;
    const folded = String(text == null ? "" : text).toLowerCase();
    return parsed.patterns.every((re) => re.test(folded));
  }

  // A row matches when EVERY term does, and a term matches when ANY of `fields` holds it. `fields` is the CALLER'S
  // record shape and defaults to the Links tab's four: the Initiatives tab names title, description and its tag
  // words, and gets the same rule without a second matcher (public/assistant.js `initFindMatch`).
  function rowMatches(link, query, fields = FIELDS) {
    // A caller that hands over a compiled RegExp is on the old single-pattern contract: one pattern over the
    // fields, the query's own `*` spanning. The boxes in the panel pass a query or a parsed object instead.
    if (query instanceof RegExp) {
      if (!link || typeof link !== "object") return false;
      const names = Array.isArray(fields) && fields.length ? fields : FIELDS;
      return names.some((field) => query.test(String(link[field] == null ? "" : link[field])));
    }
    const parsed = isParsed(query) ? query : parseQuery(query);
    if (!parsed.terms.length) return true;
    if (!link || typeof link !== "object") return false;
    const names = Array.isArray(fields) && fields.length ? fields : FIELDS;
    // Each field is folded once per row, not once per term: the terms were folded at parse time.
    const haystack = names.map((field) => String(link[field] == null ? "" : link[field]).toLowerCase());
    return parsed.patterns.every((re) => haystack.some((text) => re.test(text)));
  }

  // Filter any list of records by the same rule. `filterLinks` is this with the Links tab's own field names, so the
  // parsing, the escaping and the empty answer live in exactly one place.
  function filterRows(list, query, fields = FIELDS) {
    const rows = Array.isArray(list) ? list : [];
    const parsed = query instanceof RegExp ? null : isParsed(query) ? query : parseQuery(query);
    if (!parsed) return rows.filter((row) => rowMatches(row, query, fields));
    if (!parsed.terms.length) return rows.slice();
    return rows.filter((row) => rowMatches(row, parsed, fields));
  }

  function filterLinks(list, query) {
    return filterRows(list, query, FIELDS);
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

  root.wtLinkSearch = {
    FIELDS,
    escapeRegExp,
    termSource,
    parseQuery,
    patternFor,
    patternsFor,
    matches,
    rowMatches,
    filterRows,
    filterLinks,
    emptySentence,
  };
})(globalThis);
