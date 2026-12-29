// THE BOARD'S ONE SEARCH RULE: public/core/link-search.js.
//
// What this file pins, as a table rather than prose:
//
//   1. A SPACE MEANS AND. A query of two words finds only a row that holds BOTH, each anywhere in any of the
//      caller's fields, so a second word narrows rather than widens.
//   2. EVERY TERM IS A SUBSTRING, CASE-INSENSITIVE, with the wildcard on each side implicit. `blic/app` finds
//      `public/app.js` and `PUBLIC` finds `public`.
//   3. A DOUBLE QUOTED PHRASE IS ONE TERM with its space kept, so it matches only where the words are adjacent.
//      An UNBALANCED quote takes the rest of the query as one term rather than dropping it.
//   4. EMPTY TERMS COLLAPSE, so doubled spaces are one separator and a query of only spaces has no terms and
//      narrows nothing.
//   5. A TYPED `*` IS REDUNDANT. Leading, trailing, in the middle and alone all still work, because a star spans
//      any run and a term already matches anywhere, but no query needs one.
//   6. NOTHING ELSE IS A PATTERN. `.`, `(`, `[`, `?`, `+` and `&` are escaped, so a pasted url fragment searches
//      for that text and not for a regular expression.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

await import("../public/core/link-search.js");
const search = globalThis.wtLinkSearch;

const ROWS = [
  {
    id: "link_1",
    name: "DMR-39015 the ticket",
    description: "the Okta login work",
    url: "https://jira.prog.sefl.com/browse/DMR-39015",
  },
  {
    id: "link_2",
    name: "the pull request",
    description: "",
    url: "https://github.com/JLRoper/agent-worktree-gui/pull/980",
  },
  {
    id: "link_3",
    title: "legacy title",
    description: "a document about the * wildcard",
    url: "https://confluence.prog.sefl.com/display/MENU/Okta+login",
  },
];

const ids = (query) => search.filterLinks(ROWS, query).map((row) => row.id);

test("the module publishes the parser and the matcher as its one rule", () => {
  assert.ok(search, "public/core/link-search.js publishes globalThis.wtLinkSearch");
  assert.equal(typeof search.parseQuery, "function");
  assert.equal(typeof search.rowMatches, "function");
  assert.equal(typeof search.filterRows, "function");
  assert.equal(typeof search.filterLinks, "function");
  assert.equal(typeof search.emptySentence, "function");
  assert.deepEqual(search.FIELDS, ["name", "title", "description", "url", "tagWords"]);
});

test("the parser: one term, two terms, doubled spaces, quotes, an unbalanced quote, spaces only, and a star", () => {
  assert.deepEqual(search.parseQuery("okta").terms, ["okta"], "a single term");
  assert.deepEqual(search.parseQuery("wave delete").terms, ["wave", "delete"], "a space separates two terms");
  assert.deepEqual(search.parseQuery("  wave   delete  ").terms, ["wave", "delete"], "doubled spaces collapse");
  assert.deepEqual(search.parseQuery('"delete wave"').terms, ["delete wave"], "a quoted phrase is one term with its space");
  assert.deepEqual(search.parseQuery('"delete wave').terms, ["delete wave"], "an unbalanced quote is the rest of the query");
  assert.deepEqual(search.parseQuery("   ").terms, [], "a query of only spaces has no terms");
  assert.deepEqual(search.parseQuery("").terms, [], "an empty query has no terms");
  assert.deepEqual(search.parseQuery("*").terms, [], "a star alone has nothing to match");
  assert.deepEqual(search.parseQuery("wave*").terms, ["wave*"], "a star inside a term is kept, and spans");
  assert.deepEqual(search.parseQuery("Wave wave WAVE").terms, ["wave"], "terms are folded once and deduped");
  assert.deepEqual(search.parseQuery('"delete wave" ticket').terms, ["delete wave", "ticket"], "a phrase and a word");
  assert.equal(search.parseQuery("wave delete").text, "wave delete", "the trimmed query rides along");
  assert.equal(search.parseQuery("   ").re, null, "no terms is no highlight pattern");
  assert.ok(search.parseQuery("wave delete").re.test("a delete of the wave"), "the highlight pattern finds any one term");
});

test("a space means AND: every term has to be there, in any field", () => {
  assert.deepEqual(ids("dmr-39015"), ["link_1"], "the name, case-insensitively");
  assert.deepEqual(ids("okta login"), ["link_1", "link_3"], "both words, one row in its description, one in its url");
  assert.deepEqual(ids("okta dmr-39015"), ["link_1"], "two terms, both in different fields of one row");
  assert.deepEqual(ids("okta github"), [], "a row with only one of the two terms is excluded");
  assert.deepEqual(ids("legacy"), ["link_3"], "the legacy `title` spelling is read as the name");
  assert.deepEqual(ids("nothing at all"), [], "no row holds every word");
  assert.deepEqual(ids(""), ["link_1", "link_2", "link_3"], "an empty query is no narrowing");
  assert.deepEqual(ids("   "), ["link_1", "link_2", "link_3"], "a query of only spaces narrows nothing");
});

test("case does not matter on either side of any comparison", () => {
  assert.deepEqual(ids("OKTA LOGIN"), ids("okta login"));
  assert.deepEqual(ids("DmR-39015"), ["link_1"]);
  assert.deepEqual(ids("AGENT-WORKTREE-GUI/PULL"), ["link_2"]);
});

test("a quoted phrase keeps its space, so it matches only where the words are adjacent", () => {
  assert.deepEqual(ids('"okta login"'), ["link_1"], "the description holds the two words together");
  assert.deepEqual(ids('"login okta"'), [], "the phrase is read in the order it was typed");
  assert.deepEqual(ids('"okta login'), ["link_1"], "an unbalanced quote is still one term, not a dropped one");
  assert.deepEqual(ids('"a document about the * wildcard"'), ["link_3"], "a phrase long enough to be the whole description");
});

test("* is redundant rather than special: leading, trailing, middle, twice, and alone", () => {
  assert.deepEqual(ids("*39015"), ["link_1"], "a leading star");
  assert.deepEqual(ids("the ticket*"), ["link_1"], "a trailing star, matching nothing after it too");
  assert.deepEqual(ids("jira*DMR"), ["link_1"], "a star in the middle spans the run between two fragments");
  assert.deepEqual(ids("*okta*"), ["link_1", "link_3"], "a star at both ends");
  assert.deepEqual(ids("*"), ["link_1", "link_2", "link_3"], "a bare star narrows nothing");
  assert.deepEqual(ids("pull*980"), ["link_2"], "a star across the url's own spelling");
  assert.deepEqual(ids("pu*request"), ["link_2"], "a star where the words are not adjacent");
  assert.deepEqual(ids("x*z*"), []);
  assert.deepEqual(ids("okta*login"), ["link_1", "link_3"], "a star between two words still has to find both");
});

test("a plain term is a substring, not a prefix and not a whole field", () => {
  assert.deepEqual(ids("icket"), ["link_1"], "a term matches inside a longer run");
  assert.deepEqual(ids("equest"), ["link_2"], "and inside a word");
  assert.deepEqual(ids("public.app"), [], "a dot is not any-character");
});

test("every other character is literal, so a pasted url is searchable as it reads", () => {
  assert.deepEqual(ids("pull/980"), ["link_2"], "a slash is literal");
  assert.deepEqual(ids("display/MENU/Okta+login"), ["link_3"], "a plus is literal, not a quantifier");
  assert.deepEqual(ids("(MENU)"), [], "parentheses are literal and find nothing rather than throwing");
  assert.deepEqual(ids("[DMR-39015]"), [], "a bracket is literal and finds nothing rather than throwing");
  assert.deepEqual(ids("?filter=1"), [], "a question mark is literal");
  assert.deepEqual(ids("a document about the * wildcard"), ["link_3"], "a star typed mid-sentence is still a star");
});

test("the matcher reads the caller's fields, and a row matches when every term is in one of them", () => {
  const row = { name: "Alpha beta", description: "gamma", url: "" };
  assert.equal(search.rowMatches(row, "alpha", ["name", "description"]), true);
  assert.equal(search.rowMatches(row, "gamma", ["name", "description"]), true);
  assert.equal(search.rowMatches(row, "alpha gamma", ["name", "description"]), true, "the terms may sit in different fields");
  assert.equal(search.rowMatches(row, "alpha delta", ["name", "description"]), false, "one missing term excludes the row");
  assert.equal(search.rowMatches(row, "alpha", ["url"]), false, "a field the caller did not name is not read");
  assert.equal(search.rowMatches(null, "alpha", ["name"]), false);
  assert.equal(search.rowMatches(row, "   ", ["name"]), true, "no terms matches every row");
  assert.deepEqual(search.filterRows([row], "alpha gamma", ["name", "description"]).map((r) => r.name), ["Alpha beta"]);
});

test("the Links tab's box hands its query to this one matcher", () => {
  const src = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
  assert.ok(src.includes("api.filterLinks(byTag, linkSearch)"), "the tab filters through filterLinks, not a second rule");
  assert.ok(src.includes('placeholder="search name, description, url or tag"'), "the placeholder names the tag field too");
  assert.ok(src.includes("a space means every word has to be there, and double quotes keep a phrase together"), "the box states the rule");
  // THE TAG FILTER AND THE BOX COMPOSE (queue row 1580): the tag pass narrows first and the search reads what survived,
  // so pressing a tag narrows the search instead of replacing it.
  assert.ok(src.includes("const byTag = filtering && tagApi"), "the tag pass is its own step");
  assert.ok(src.includes("return api ? api.filterLinks(byTag, linkSearch) : byTag"), "and the box reads the tagged set");
});

test("the empty sentence names the narrowing that produced the zero", () => {
  assert.equal(search.emptySentence({}), "");
  assert.equal(search.emptySentence({ query: "  " }), "");
  assert.equal(search.emptySentence({ query: "nope" }), 'no link matches "nope"');
  assert.equal(search.emptySentence({ query: "nope", filterTitle: "SSO migration", total: 12 }), 'no link filed under SSO migration matches "nope"');
  assert.equal(search.emptySentence({ filterTitle: "SSO migration", total: 12 }), "no link is filed under SSO migration");
  assert.equal(search.emptySentence({ query: "nope", total: 0 }), 'no link matches "nope"');
});
