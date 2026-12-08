// THE SEARCH BOX ON THE CLARIFY POPUP: the board's ONE matcher, over the fields a Clarify row is made of.
//
// The popup does not own a rule. `public/core/clarify-history.js` names the fields a record is searched by and hands the
// query to `globalThis.wtLinkSearch.parseQuery` (public/core/link-search.js), the same parser the Links and Initiatives
// popups use, so what a word means in this box is what it means in those. What this file pins, in the row's own words:
//
//   1. CASE-INSENSITIVE, EVERY TERM A SUBSTRING. "OKTA" finds "the Okta client" and "ave del" finds "wave delete".
//   2. A SPACE MEANS AND. "wave delete" finds only the row that holds BOTH words, each anywhere in any of its fields -
//      a term in the question and another in a label is still a hit, and two words find FEWER rows than one.
//   3. DOUBLE QUOTES KEEP A PHRASE. `"wave delete"` matches only where the two words are adjacent; `"delete wave"` is a
//      phrase that row does not hold, so it matches nothing.
//   4. THE FIELDS ARE WHAT THE ROW DRAWS: its question, the thread and turn it came from, its three names, every label
//      it offered, and the answer the reader chose (or the reply that stood in for one). Anything else - an age, a
//      sequence number - is not searchable, so a query cannot find a row by a number the reader never saw written.
//   5. EMPTY NARROWS NOTHING. "" and a query of only spaces show every row, in the order the caller handed them in.
//   6. THE COUNT IS THE MATCHED RECORDS, never the rows the render cap drew: sixty matches are "60", fifty drawn.
import assert from "node:assert/strict";
import test from "node:test";
import "../public/core/link-search.js";
import "../public/core/clarify-history.js";

const Core = globalThis.wtClarifyHistory;
const search = globalThis.wtLinkSearch;

const ROWS = [
  {
    seq: 4,
    state: "open",
    question: "Should the wave delete run on Friday?",
    thread: "menusso",
    jobId: "job-7",
    agent: "the Menu agent",
    tree: "oauth2-multi",
    assistantName: "Assistant #1",
    choices: ["Delete the wave", "Keep it"],
    askedAt: "2026-01-01T00:04:00.000Z",
  },
  {
    seq: 3,
    state: "answered",
    question: "Which token should the Okta client use?",
    thread: "tokens",
    jobId: "job-5",
    agent: "the Okta agent",
    tree: "oauth2-multi",
    assistantName: "Assistant #1",
    choices: ["the gateway token", "the session token"],
    answer: "the gateway token",
    answeredBy: "reader",
    answeredAt: "2026-01-01T00:03:00.000Z",
    askedAt: "2026-01-01T00:03:00.000Z",
  },
  {
    seq: 2,
    state: "replied",
    question: "Land the report?",
    thread: "landing",
    jobId: "job-4",
    agent: "the landing agent",
    tree: "oauth2-multi",
    assistantName: "Assistant #2",
    choices: ["Squash it", "Keep the commits"],
    reply: { text: "yes, squash it", at: "2026-01-01T00:02:00.000Z" },
    askedAt: "2026-01-01T00:02:00.000Z",
  },
  {
    seq: 1,
    state: "closed",
    question: "Merge the branch now?",
    thread: "landing",
    jobId: "job-3",
    agent: "the landing agent",
    tree: "oauth2-multi",
    assistantName: "Assistant #2",
    choices: ["Merge", "Wait"],
    closedWhy: "cancelled",
    askedAt: "2026-01-01T00:01:00.000Z",
  },
];

const seqs = (rows) => rows.map((r) => r.seq);

// ---- the rule ----------------------------------------------------------------------------------------------------
test("a word finds every row that holds it, case-insensitively and inside a longer run", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "OKTA")), [3]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "okta")), [3]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "ave del")), [4], "a term is a substring, not a whole word");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "landing")), [2, 1], "the order the caller handed in is kept");
});

test("a space means AND: every word has to be there, so a second word narrows rather than widens", () => {
  const one = Core.filterEntries(ROWS, "wave");
  const two = Core.filterEntries(ROWS, "wave delete");
  assert.deepEqual(seqs(one), [4]);
  assert.deepEqual(seqs(two), [4]);
  assert.equal(two.length, 1);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "wave delete friday")), [4]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "wave okta")), [], "two words from two rows find neither");
});

test("a term may sit in one field and the second in another: the row is the unit, not the field", () => {
  // "wave" is in the question, "keep it" is an offered label.
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "wave \"keep it\"")), [4]);
});

test("double quotes keep a phrase together, and only where the words are adjacent", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, '"wave delete"')), [4]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, '"delete wave"')), [], "the words are not adjacent in that question");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, '"the gateway token"')), [3]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, '"gateway the token"')), []);
});

test("nothing but the row's own words is a pattern: a bracket is a bracket, not a regular expression", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "[wave]")), []);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "wave.")), []);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "wave?")), []);
});

// ---- the fields --------------------------------------------------------------------------------------------------
test("the thread and the turn it came from are searched", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "menusso")), [4], "the thread");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "job-5")), [3], "the turn the row came from");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "tokens")), [3]);
});

test("the three names the row prints are searched", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "the OKTA AGENT")), [3]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "oauth2-multi")), [4, 3, 2, 1], "every row filed under that tree");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "assistant #2")), [2, 1]);
});

test("every offered label and the chosen answer are searched", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "session token")), [3], "a label the reader did not choose");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "squash")), [2], "the answer a reply stood in for");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "gateway")), [3]);
});

test("a number the row never draws is not searchable", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "2026")), [], "the timestamp is not one of the row's fields");
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "00:04")), [], "neither is the clock");
});

// ---- the empty query ---------------------------------------------------------------------------------------------
test("an empty query narrows nothing, and a query of only spaces is empty", () => {
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "")), [4, 3, 2, 1]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, "   ")), [4, 3, 2, 1]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, null)), [4, 3, 2, 1]);
  assert.deepEqual(seqs(Core.filterEntries(ROWS, '""')), [4, 3, 2, 1], "a pair of quotes has no terms");
});

// ---- the count, and the cap --------------------------------------------------
test("the matched count is what the box reports, and the cap still draws only its page of it", () => {
  const sixty = Array.from({ length: 60 }, (_, i) => ({
    seq: 1000 + i,
    state: "open",
    question: `question about the wave delete number ${i}`,
    thread: `thread-${i}`,
    jobId: `job-${1000 + i}`,
    agent: "an agent",
    tree: "a tree",
    assistantName: "Assistant #1",
    choices: [],
  }));
  const matched = Core.filterEntries(sixty, "wave");
  assert.equal(matched.length, 60, "the count beside the box is every matched record");
  const cap = Core.capOf(matched, Core.RENDER_CAP);
  assert.equal(cap.shown, Core.RENDER_CAP, "fifty drawn");
  assert.equal(cap.total, 60, "the footer's total is the matched set, not the drawn page");
  assert.equal(cap.more, true);
  assert.equal(
    Core.filterEntries(sixty, "wave 59").length,
    1,
    "a second word narrows the matched set before the cap is applied",
  );
});

test("the popup's rule is the shared one, not a copy of it", () => {
  assert.ok(search && typeof search.parseQuery === "function", "link-search.js is the parser");
  const parsed = search.parseQuery('"wave delete"');
  assert.deepEqual(parsed.terms, ["wave delete"]);
  // The same row, matched by the module the popup calls and by the raw fields it names.
  const record = Core.searchRecordOf(ROWS[0]);
  assert.deepEqual(Object.keys(record).sort(), [...Core.SEARCH_FIELDS].sort());
  assert.equal(search.rowMatches(record, parsed, Core.SEARCH_FIELDS), true);
  assert.equal(search.rowMatches(Core.searchRecordOf(ROWS[1]), parsed, Core.SEARCH_FIELDS), false);
});
