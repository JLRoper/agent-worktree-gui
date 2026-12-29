// THE INITIATIVES TAB'S SEARCH BOX (row 890): one field over the title, the description and the tag words.
//
// The facts pinned here are the ones a rewrite could quietly lose:
//
//   1. THE RULE IS THE LINKS TAB'S. `wtLinkSearch.parseQuery` and `rowMatches` parse and read the query - a space
//      means AND, every term is a case-insensitive substring, a quoted phrase keeps its space - so the boxes cannot
//      grow different meanings for the same word. The painter names its three fields; it does not write a second
//      matcher.
//   2. THE FIELDS ARE THE CARD'S THREE. A word in the title, in the description, or in a tag's ident or name finds
//      the card; a word in none does not, and a card with no tags cannot match a tag word.
//   3. THE FILTERED-EMPTY LIST IS NOT AN EMPTY BOARD. It names the query (and the tag label when both narrow), counts
//      the cards that exist, and carries a Clear for the search and - when the tag filter is the other half - one
//      for the tags.
//   4. THE PANE WIRES the box, its live count, the clear-x and Escape, composes the search WITH the tag filter, and
//      keeps every card's real index and the unfiltered length, so a filtered-out card does not make a ctrl move
//      name a place in the filtered view.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/link-search.js");
const search = globalThis.wtLinkSearch;
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const style = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The helpers, cut from the painter so the test runs the same code the tab runs - the same contract the link row's
// test uses for initLinkRowHtml.
const helperSrc = sliceBetween(assistant, 'const INIT_FIND_FIELDS = ["title", "description", "tags"];', "  // ---- the board's tags");
const { INIT_FIND_FIELDS, initFindRow, initFindMatch, initFindCountText, initFindEmptyHtml } = new Function(
  "esc",
  `${helperSrc}; return { INIT_FIND_FIELDS, initFindRow, initFindMatch, initFindCountText, initFindEmptyHtml };`,
)(esc);

const SSO = { id: "tag_sso", ident: "SSO", name: "single sign on", description: "Okta through the menu" };
const KAFKA = { id: "tag_kafka", ident: "Kafka", name: "event driven", description: "" };

test("the card is found by its title, its description, a tag's ident and a tag's name", () => {
  const init = { title: "SSO migration", description: "the Okta login work", tagIds: [SSO.id] };
  assert.equal(initFindMatch(init, "migration", [SSO]), true, "a word in the title");
  assert.equal(initFindMatch(init, "OKTA", [SSO]), true, "a word in the description, in any case");
  assert.equal(initFindMatch(init, "sso", [SSO]), true, "a tag's ident");
  assert.equal(initFindMatch(init, "SIGN ON", [SSO]), true, "a tag's name");
  assert.equal(initFindMatch(init, "kafka", [SSO]), false, "a word in none of the three fields");
  assert.equal(initFindMatch({ title: "the cleanup", description: "no tag words here", tagIds: [] }, "kafka", []), false, "a tag word cannot find a card with no tags");
  assert.equal(initFindMatch({ title: "", description: "", tagIds: [] }, "sso", []), false, "an empty card matches nothing but an empty query");
  assert.equal(initFindMatch(init, "", [SSO]), true, "no query is no narrowing");
  assert.equal(initFindMatch(init, "   ", [SSO]), true, "whitespace is no query");
  // The record the matcher reads: three names, and the tag words joined from ident and name.
  assert.deepEqual(INIT_FIND_FIELDS, ["title", "description", "tags"]);
  assert.equal(initFindRow(init, [SSO]).tags, "SSO single sign on");
  assert.equal(initFindRow(init, [KAFKA, SSO]).tags, "Kafka event driven SSO single sign on");
});

test("the star wildcard and the escaping are the Links matcher's, not a second rule", () => {
  const init = { title: "SSO migration", description: "see docs/plan (v2) - the Okta login work", tagIds: [] };
  assert.equal(initFindMatch(init, "ok*login", []), true, "* matches the run between two words");
  assert.equal(initFindMatch(init, "*migration", []), true, "a leading star");
  assert.equal(initFindMatch(init, "work*", []), true, "a trailing star");
  assert.equal(initFindMatch(init, "*", []), true, "a star alone is every card");
  assert.equal(initFindMatch(init, "(v2)", []), true, "parentheses are literal");
  assert.equal(initFindMatch(init, "v2.", []), false, "a dot is literal, not any character");
  assert.equal(initFindMatch(init, "docs?plan", []), false, "a question mark is literal, not an optional character");
  // The same rule through the module's own entry point, over records of this tab's shape.
  const rows = [
    { title: "SSO migration", description: "the Okta login work", tags: "SSO single sign on" },
    { title: "Kafka cleanup", description: "", tags: "Kafka event driven" },
  ];
  assert.deepEqual(search.filterRows(rows, "ok*login", INIT_FIND_FIELDS).map((r) => r.title), ["SSO migration"]);
  assert.deepEqual(search.filterRows(rows, "event", INIT_FIND_FIELDS).map((r) => r.title), ["Kafka cleanup"]);
  assert.equal(search.filterRows(rows, "zzz", INIT_FIND_FIELDS).length, 0);
  // filterLinks keeps its own four fields: the reuse added a field list, it did not change what a link is.
  assert.deepEqual(
    search.filterLinks([{ id: "l1", name: "the ticket", url: "https://jira.test/browse/DMR-1" }], "dmr-1").map((r) => r.id),
    ["l1"],
  );
  // The painter's predicate compiles and reads through the module rather than writing a regex of its own.
  assert.ok(helperSrc.includes("api.parseQuery") && helperSrc.includes("api.rowMatches"));
  assert.equal(/new RegExp/.test(helperSrc), false, "no second regex compiler in the initiative search");
});

test("a space means AND and a quoted phrase keeps its space, through the same parser as the Links tab", () => {
  const init = { title: "SSO migration", description: "the Okta login work", tagIds: [] };
  assert.equal(initFindMatch(init, "okta login", []), true, "two words, both in the description");
  assert.equal(initFindMatch(init, "okta kafka", []), false, "a second word narrows: a row with one of two is excluded");
  assert.equal(initFindMatch({ title: "SSO migration", description: "the Okta work", tagIds: [] }, "okta login", []), false, "the missing term is not assumed");
  assert.equal(initFindMatch(init, '"okta login"', []), true, "the phrase is adjacent in the description");
  assert.equal(initFindMatch(init, '"login okta"', []), false, "the phrase is read in the order it was typed");
  assert.equal(initFindMatch(init, '"okta login', []), true, "an unbalanced quote is still one term");
  assert.equal(initFindMatch(init, "OKTA LOGIN", []), true, "case does not matter");
  assert.equal(initFindMatch(init, "  okta   login  ", []), true, "doubled spaces collapse");
  assert.equal(initFindMatch({ title: "the cleanup", description: "", tagIds: [] }, "okta login", []), false, "a card with neither word is excluded");
  assert.equal(initFindMatch(init, "   ", []), true, "a query of only spaces narrows nothing");
  assert.deepEqual(search.parseQuery("okta login").terms, ["okta", "login"], "the terms the pane hands the matcher");
});

test("the filtered-empty list names the narrowing, counts the cards and carries both ways back", () => {
  const html = initFindEmptyHtml({ query: "zzz", tagLabel: "any of SSO", total: 4, tagFiltering: true });
  assert.ok(html.includes("data-init-findempty"), "its own block, not the tag-only one");
  assert.ok(html.includes("no active initiative matches &quot;zzz&quot; and carries any of SSO"), html);
  assert.ok(html.includes("4 active initiatives exist - the search is hiding them, together with the tag filter"), html);
  assert.ok(html.includes("The search reads titles, descriptions and tags"), "the fields are named where the reader asks");
  assert.ok(html.includes("data-init-findclear") && html.includes(">Clear the search<"));
  assert.ok(html.includes("data-init-tagclear") && html.includes(">Clear the tag filter<"));
  const one = initFindEmptyHtml({ query: "nope", total: 1, tagFiltering: false });
  assert.ok(one.includes("no active initiative matches &quot;nope&quot;"));
  assert.ok(one.includes("1 active initiative exists - the search is hiding it."), one);
  assert.ok(one.includes("data-init-findclear"));
  assert.equal(one.includes("data-init-tagclear"), false, "no tag Clear when no tag is narrowing");
  // The count beside the box is a result count while anything narrows the list, and the plain total at rest.
  assert.equal(initFindCountText(3, 12, "okta"), "3 of 12 initiatives");
  assert.equal(initFindCountText(12, 12, ""), "12 initiatives");
  assert.equal(initFindCountText(1, 1, "sso"), "1 of 1 initiative");
  // THE TAG FILTER IS PART OF THE QUESTION (queue row 1580): a board narrowed by tags alone reports what survived.
  assert.equal(initFindCountText(4, 12, "", true), "4 of 12 initiatives");
  assert.equal(initFindCountText(12, 12, "", false), "12 initiatives");
});

test("the pane draws the box above the tags, composes the two filters and keeps Escape in its own field", () => {
  const box = assistant.indexOf('data-init-find value="${esc(initQuery)}"');
  const tagRow = assistant.indexOf("${initTagFilterRowHtml()}");
  const cards = assistant.indexOf("pageItems.map((init, at) => initCardHtml");
  assert.ok(box > 0 && tagRow > box && cards > tagRow, "the box, then the tag row, then the cards");
  assert.ok(assistant.includes('placeholder="search title, description or tags"'));
  assert.ok(assistant.includes("a space means every word has to be there, and double quotes keep a phrase together"), "the rule is in the box's title and the empty copy");
  assert.ok(assistant.includes("data-init-findcount"), "the live count is drawn beside the box");
  assert.ok(assistant.includes("data-init-findclear"), "the clear-x is drawn beside the box");
  assert.ok(assistant.includes("list.filter(tagMatch).filter(findMatch)"), "the search composes with the tag filter");
  assert.ok(assistant.includes("initFindMatch(init, initQuery, initTagsFor(init))"), "the card's own tag words are the third field");
  assert.ok(
    assistant.includes("initArchivedMatches(init, initSearch) && tagMatch(init)"),
    "the archived view's own search is untouched",
  );
  // The input listener answers the active box before the archived one, and each writes only its own state.
  const findBranch = assistant.indexOf('closest("[data-init-find]")');
  const archivedBranch = assistant.indexOf('closest("[data-init-search]")');
  assert.ok(findBranch > 0 && archivedBranch > findBranch, "the new branch sits before the archived one");
  assert.ok(assistant.includes('initQuery = String(find.value ?? "")'));
  // Escape is answered only when the caret is in this box, and it does not bubble to the rail's own Escape.
  const escapeBlock = sliceBetween(assistant, 'if (e.key !== "Escape") return;', "// The words are kept outside the DOM");
  assert.ok(escapeBlock.includes('closest("[data-init-find]")'));
  assert.ok(escapeBlock.includes("e.stopPropagation()"));
  assert.ok(escapeBlock.includes('initQuery = ""'));
  // A filtered card keeps its real place: the arrow fallback is the unfiltered index and the arrows read the
  // unfiltered length, so a hidden top row cannot make a ctrl move ambiguous.
  assert.ok(assistant.includes("const activePlaces = new Map(list.map((init, at) => [init, at]));"));
  assert.ok(assistant.includes("activePlaces.get(init) ?? at"));
  assert.ok(assistant.includes("initCardHtml(init, activePlaces.get(init) ?? at, list.length)"));
  assert.ok(assistant.includes("const position = Number(init.position) > 0 ? Number(init.position) : at + 1;"));
  // The row has a sheet rule, so the box and the count sit on one line rather than stacking.
  assert.ok(style.includes("#as-initiatives .init-searchrow {"));
  assert.ok(style.includes("#as-initiatives .init-searchcount {"));
});
