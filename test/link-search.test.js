// THE LINKS TAB'S SEARCH BOX: public/core/link-search.js.
//
// What this file pins, as a table rather than prose:
//
//   1. CONTAINS, CASE-INSENSITIVE, over the name, the description AND the url. A word in any one of the three finds
//      the row; a word in none of them does not.
//   2. `*` IS A WILDCARD ANYWHERE. Leading, trailing, in the middle, twice in one query and alone all work, and it
//      matches any run of characters including none.
//   3. NOTHING ELSE IS A PATTERN. `.`, `(`, `[`, `?`, `+` and `&` are escaped, so a pasted url fragment searches for
//      that text and not for a regular expression.
//   4. THE EMPTY SENTENCE NAMES THE NARROWING that produced the zero (the query, the initiative, or both), because
//      "no results" over a board that holds links reads as an empty registry.
import assert from "node:assert/strict";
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

test("the module publishes its one rule", () => {
  assert.ok(search, "public/core/link-search.js publishes globalThis.wtLinkSearch");
  assert.equal(typeof search.filterLinks, "function");
  assert.equal(typeof search.emptySentence, "function");
  assert.deepEqual(search.FIELDS, ["name", "title", "description", "url"]);
});

test("a contains over each of the three fields, case-insensitively", () => {
  assert.deepEqual(ids("dmr-39015"), ["link_1"], "the name, case-insensitively");
  assert.deepEqual(ids("OKTA LOGIN"), ["link_1"], "the description, case-insensitively");
  assert.deepEqual(ids("okta+login"), ["link_3"], "the url, as its own spelling has it");
  assert.deepEqual(ids("agent-worktree-gui/pull"), ["link_2"], "a url fragment finds the row");
  assert.deepEqual(ids("legacy"), ["link_3"], "the legacy `title` spelling is read as the name");
  assert.deepEqual(ids("nothing at all"), []);
  assert.deepEqual(ids(""), ["link_1", "link_2", "link_3"], "an empty query is no narrowing");
  assert.deepEqual(ids("   "), ["link_1", "link_2", "link_3"]);
});

test("* is a wildcard anywhere: leading, trailing, middle, twice, and alone", () => {
  assert.deepEqual(ids("*39015"), ["link_1"], "a leading wildcard");
  assert.deepEqual(ids("the ticket*"), ["link_1"], "a trailing wildcard, matching nothing after it too");
  assert.deepEqual(ids("jira*DMR"), ["link_1"], "a wildcard in the middle");
  assert.deepEqual(ids("*okta*"), ["link_1", "link_3"], "a wildcard at both ends");
  assert.deepEqual(ids("*"), ["link_1", "link_2", "link_3"], "a bare wildcard matches every row");
  assert.deepEqual(ids("pull*980"), ["link_2"], "a wildcard across the url's own spelling");
  assert.deepEqual(ids("pu*request"), ["link_2"], "a wildcard where the words are not adjacent");
  assert.deepEqual(ids("x*z*"), []);
});

test("every other character is literal, so a pasted url is searchable as it reads", () => {
  assert.deepEqual(ids("pull/980"), ["link_2"], "a slash is literal");
  assert.deepEqual(ids("display/MENU/Okta+login"), ["link_3"], "a plus is literal, not a quantifier");
  assert.deepEqual(ids("(MENU)"), [], "parentheses are literal and find nothing rather than throwing");
  assert.deepEqual(ids("[DMR-39015]"), [], "a bracket is literal and finds nothing rather than throwing");
  assert.deepEqual(ids("?filter=1"), [], "a question mark is literal");
  assert.deepEqual(ids("a document about the * wildcard"), ["link_3"], "a star the reader typed mid-sentence is still a wildcard");
});

test("the empty sentence names the narrowing that produced the zero", () => {
  assert.equal(search.emptySentence({}), "");
  assert.equal(search.emptySentence({ query: "  " }), "");
  assert.equal(search.emptySentence({ query: "nope" }), 'no link matches "nope"');
  assert.equal(search.emptySentence({ query: "nope", filterTitle: "SSO migration", total: 12 }), 'no link filed under SSO migration matches "nope"');
  assert.equal(search.emptySentence({ filterTitle: "SSO migration", total: 12 }), "no link is filed under SSO migration");
  assert.equal(search.emptySentence({ query: "nope", total: 0 }), 'no link matches "nope"');
});
