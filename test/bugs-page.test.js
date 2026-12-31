// THE GLOBAL BUGS PAGE'S DECIDING HALF: the three filters the reader named, the line, the groups and the folds.
//
// The browser gestures (the button, a filter change, Escape, a press on a group head) are proved by
// tools/verify-bugs-slice.mjs against a real panel. What this file pins is the half that DECIDES what is on the page:
//
//   1. `bugPageFiltered` narrows by project, by severity and by status - each on its own, and together;
//   2. the page's markup carries all three selects and one group head per surviving project, and - the default - NO
//      entry at all until that head is pressed (queue row 1771);
//   3. the line says how much of the store the filters leave, and an empty answer says so instead of drawing nothing;
//   4. `bugOpenTotal` is the header button's number: every project's open entries summed, and NULL until a count has
//      been read (an unknown count is not a clean fleet);
//   5. a folded head carries the store's count per status, its total, and the repo card's ratio bar with its counts
//      spoken on the bar itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegions } from "../tools/panel-testkit.mjs";

const source = readFileSync(new URL("../public/board/bugs-page.js", import.meta.url), "utf8");
const region = sliceRegions(source, "the bugs page section");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const BUG_SEVERITIES = ["blocker", "bug", "clunky", "idea"];
const BUG_STATUSES = ["open", "fixed", "wontfix", "promoted", "gone"];

const build = () => {
  const bs = { counts: null, page: null, assistants: [{ id: "assistant-2", name: "Assistant #2" }] };
  // The renderer is board/bugs.js's own function; here it is a stub that RECORDS the options it was handed, so a test can
  // ask which row was given the promote form and whether that form was told it is filing (row 1319).
  const calls = [];
  const renderer = (project, entry, opts = {}) => {
    calls.push({ project, id: entry.id, promoting: opts.promoting || null, busy: opts.busy });
    return `<entry data-project="${project}" data-id="${entry.id}"${opts.promoting ? ` data-form="1"` : ""}></entry>`;
  };
  const api = new Function(
    "esc",
    "bugState",
    "bugEntryHtml",
    "BUG_SEVERITIES",
    "BUG_STATUSES",
    `${region}
return { bugPage, bugOpenTotal, bugPageMatches, bugPageFiltered, bugPageProjects, bugPageOptions, bugPageRowHtml,
  bugPageGroupHeadHtml, bugPageProjectCounts, bugPageBarSegments, bugPageBarSay, bugPageBarHtml, bugPageGroupOpen,
  bugPageSetGroupOpen, bugPageGroupBodyId, bugPageHay, bugPageQueryHit, bugPageLineText, bugPageListHtml, bugPageHtml };`,
  )(esc, () => bs, renderer, BUG_SEVERITIES, BUG_STATUSES);
  return { ...api, bs, calls };
};

const entry = (over = {}) => ({
  id: 1,
  project: "alpha",
  title: "a finding",
  severity: "bug",
  status: "open",
  ...over,
});

/** A store of four entries across two projects, in the order the read answered them. */
const seed = (api) => {
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", severity: "blocker", status: "open", title: "the blocker in alpha" }),
    entry({ id: 2, project: "alpha", severity: "clunky", status: "gone", title: "the gone one in alpha" }),
    entry({ id: 3, project: "beta", severity: "bug", status: "open", title: "the bug in beta" }),
    entry({ id: 4, project: "beta", severity: "idea", status: "fixed", title: "the idea in beta" }),
  ];
  api.bugPage().projects = [
    { project: "alpha", counts: { open: 1, gone: 1, total: 2 } },
    { project: "beta", counts: { open: 1, fixed: 1, total: 2 } },
  ];
};

const ids = (list) => list.map((e) => e.id);
/** The group heads one paint drew, in document order. */
const heads = (html) => [...String(html).matchAll(/data-bugs-page-head="([^"]+)"/g)].map((m) => m[1]);
/** The ENTRY rows one paint drew, in document order - the drawn row count the reader sees. */
const rows = (html) => [...String(html).matchAll(/data-bugs-page-row="([^"]+)"/g)].map((m) => m[1]);

test("the three filters narrow the one list, on their own and together", () => {
  const api = build();
  seed(api);
  const page = api.bugPage();
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2, 3, 4], "no filter is every entry, in the store's order");

  page.project = "alpha";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "project narrows to that project's entries");
  page.project = "beta";
  assert.deepEqual(ids(api.bugPageFiltered()), [3, 4]);

  page.project = "";
  page.severity = "bug";
  assert.deepEqual(ids(api.bugPageFiltered()), [3], "severity narrows on its own");
  page.severity = "blocker";
  assert.deepEqual(ids(api.bugPageFiltered()), [1]);

  page.severity = "";
  page.status = "open";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 3], "status narrows on its own");
  page.status = "gone";
  assert.deepEqual(ids(api.bugPageFiltered()), [2], "gone is one of the statuses the page filters by");

  page.status = "open";
  page.project = "beta";
  page.severity = "bug";
  assert.deepEqual(ids(api.bugPageFiltered()), [3], "all three together are one entry");

  page.q = "beta";
  assert.deepEqual(ids(api.bugPageFiltered()), [3], "the text filter narrows the same rows");
  page.q = "nothing matches this";
  assert.deepEqual(ids(api.bugPageFiltered()), []);
});

test("the page draws three selects, one head per project, and NO entry until a head is pressed", () => {
  const api = build();
  seed(api);
  const html = api.bugPageHtml();
  for (const kind of ["project", "severity", "status"]) {
    assert.match(html, new RegExp(`data-bugs-page-filter="${kind}"`), `the ${kind} filter is on the page`);
  }
  assert.match(html, /any project/);
  assert.match(html, /any severity/);
  assert.match(html, /any status/);
  for (const state of BUG_STATUSES) assert.ok(html.includes(`<option value="${state}"`), `the status filter offers ${state}`);
  // ROW 1763: the light-blue name is a GROUP HEAD now, one per project, in the order the store names them.
  assert.deepEqual(heads(html), ["alpha", "beta"], "one heading per project");
  // ROW 1771: AND IT OPENS ON NOTHING. A cold page draws no entry at all - the rows are absent, not hidden - because
  // every group is folded until the reader presses its head.
  assert.deepEqual(rows(html), [], "a page nobody has pressed draws ZERO entries");
  assert.equal((html.match(/aria-expanded="false"/g) || []).length, 2, "both heads say they are folded");
  assert.doesNotMatch(html, /aria-expanded="true"/, "no head claims to be open");
  assert.equal((html.match(/class="chev" aria-hidden="true">\u25b8</g) || []).length, 2, "both carets point right");
  assert.match(html, /4 of 4 entries shown - 2 open in the store/, "the line counts the store's ENTRIES and what the filters leave");
});

// ROW 1771: A PRESS IS THE WHOLE HEAD, AND IT DRAWS THAT GROUP AND ONLY THAT GROUP. The state is the page's own record,
// so the two directions are the same record read back - and the markup has to agree with it in both.
test("a press opens one group, a second press folds it, and the markup follows the record", () => {
  const api = build();
  seed(api);

  assert.equal(api.bugPageSetGroupOpen("alpha", true), true, "the press opens alpha");
  assert.equal(api.bugPageGroupOpen("alpha"), true);
  assert.equal(api.bugPageGroupOpen("beta"), false, "and leaves beta as the default: folded");
  const opened = api.bugPageHtml();
  assert.deepEqual(rows(opened), ["alpha", "alpha"], "alpha's two entries are drawn; no other project's are");
  assert.match(opened, /data-bugs-page-head="alpha"[^>]*aria-expanded="true"/, "alpha's head says it is open");
  assert.match(opened, /data-bugs-page-head="beta"[^>]*aria-expanded="false"/, "beta's head still says it is folded");
  assert.match(opened, /class="chev" aria-hidden="true">\u25be</, "the open head's caret turns down");
  assert.equal((opened.match(/data-bugs-page-group-body="([^"]+)"/g) || []).length, 1, "one group body is drawn, not two");
  assert.match(opened, /aria-controls="bugs-page-group-alpha"/, "the head names the body it controls");
  assert.match(opened, /id="bugs-page-group-alpha"/, "and the body carries that id");
  assert.match(
    opened,
    /data-bugs-page-head="alpha"[^>]*title="alpha: 2 entries - 1 open, 1 gone\. Press to fold its entries\."/,
    "the head says what it holds and what a press does",
  );
  assert.match(
    opened,
    /data-bugs-page-head="alpha"[^>]*aria-label="alpha: 2 entries - 1 open, 1 gone\. Press to fold its entries\."/,
    "and the same sentence is the button's accessible name, so a screen reader hears the counts",
  );

  assert.equal(api.bugPageSetGroupOpen("alpha", false), false, "the second press folds it");
  const folded = api.bugPageHtml();
  assert.deepEqual(rows(folded), [], "and its entries are gone from the page again");
  assert.match(folded, /data-bugs-page-head="alpha"[^>]*aria-expanded="false"/, "the head tells the truth on the way back");
  assert.match(folded, /data-bugs-page-head="alpha"[^>]*title="alpha: 2 entries - 1 open, 1 gone\. Press to open its entries\."/);
});

// ROW 1771: THE COUNTS BY STATUS IN THE HEAD, read from the STORE's own numbers. The store carries five statuses; the
// head names every one the project actually holds, drops the zeros, and keeps the total the filters are measured against.
test("a folded head carries the store's count per status and the project's total", () => {
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", severity: "blocker", status: "open" }),
    entry({ id: 2, project: "alpha", severity: "bug", status: "open" }),
    entry({ id: 3, project: "alpha", severity: "bug", status: "fixed" }),
    entry({ id: 4, project: "alpha", severity: "clunky", status: "promoted" }),
    entry({ id: 5, project: "alpha", severity: "idea", status: "gone" }),
  ];
  api.bugPage().projects = [{ project: "alpha", counts: { open: 2, fixed: 1, wontfix: 0, promoted: 1, gone: 1, total: 5 } }];
  const html = api.bugPageHtml();
  assert.match(html, /alpha - 5 entries/, "the head keeps the project's total");
  assert.match(html, /data-bugs-page-statuses="open:2,fixed:1,promoted:1,gone:1"/, "every status the store holds, zero counts dropped");
  assert.match(html, />2 open, 1 fixed, 1 promoted, 1 gone</, "and the same counts in words a reader can read folded");
  assert.doesNotMatch(html, /0 wontfix/, "a status the project carries none of is not drawn as a zero");
});

// ROW 1771: THE STATUSES ARE THE STORE'S VOCABULARY, NOT AN ASSUMED PAIR. A read that names two statuses counts two; the
// module's constant is only the fallback for the frame before the read lands.
test("the head's statuses come from the read's own vocabulary", () => {
  const api = build();
  api.bs.statuses = ["open", "fixed"];
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", status: "open" }),
    entry({ id: 2, project: "alpha", status: "fixed" }),
  ];
  api.bugPage().projects = [{ project: "alpha", counts: { open: 1, fixed: 1, wontfix: 4, total: 6 } }];
  const html = api.bugPageHtml();
  assert.match(html, /data-bugs-page-statuses="open:1,fixed:1"/, "only the statuses this store names are counted");
  assert.doesNotMatch(html, /wontfix/, "a status outside the vocabulary is not invented into the head");
});

// ROW 1771: THE RATIO BAR IS THE REPO CARDS' BAR. Same markup shape, same tokens, same declared order (settled first,
// then outstanding, then the attention share, then the share that left the surface), a segment only for a non-zero
// count, widths as flex-grow, and the counts spoken - a bar of colours alone is unreadable.
test("the head's ratio bar is the repo card bar, and it says its counts", () => {
  const api = build();
  const counts = { fixed: 1, wontfix: 3, open: 5, gone: 2, promoted: 1, total: 12 };
  const segs = api.bugPageBarSegments(counts);
  assert.deepEqual(
    segs.map((s) => [s.cls, s.count]),
    [
      ["tal-merged", 1],
      ["tal-nocommits", 3],
      ["tal-unmerged", 5],
      ["tal-dirty", 2],
      ["tal-pending", 1],
    ],
    "settled, nothing, outstanding, attention, in flight - the repo bar's own slot order",
  );
  assert.deepEqual(api.bugPageBarSegments({ open: 2 }).map((s) => [s.cls, s.count]), [["tal-unmerged", 2]], "a zero count draws no segment");
  assert.deepEqual(api.bugPageBarSegments({}).map((s) => [s.cls, s.count]), [["tal-none", 1]], "nothing counted is one neutral segment");

  const html = api.bugPageBarHtml("alpha", counts);
  assert.match(html, /^<span class="chip tally" role="img" aria-label="[^"]+" title="[^"]+" data-bugs-page-bar="alpha">/, "the bar is the repo card's capsule");
  assert.match(html, /<span class="tally-track">/);
  for (const [cls, n] of [["tal-merged", 1], ["tal-nocommits", 3], ["tal-unmerged", 5], ["tal-dirty", 2], ["tal-pending", 1]]) {
    assert.ok(html.includes(`<span class="tally-seg ${cls}" style="flex-grow:${n}"></span>`), `${cls} is drawn at flex-grow ${n}`);
  }
  assert.match(
    html,
    /aria-label="the status split of alpha's 12 entries, left to right: 1 fixed, 3 wontfix, 5 open, 2 gone, 1 promoted"/,
    "the bar's text alternative names every count, in the order the bar draws them",
  );
  assert.match(html, /title="the status split of alpha's 12 entries/, "and the same words on the hover title");
  assert.equal(api.bugPageBarSay("alpha", {}), "alpha: nothing counted - no entry in any status", "an empty project says so rather than drawing a lie");
});

// ROW 1771: A FILTER THAT MATCHES INSIDE A FOLDED GROUP SAYS SO IN THE HEAD. It does not open the group: the fold is the
// reader's own choice, and a lazy filter that opened groups as it typed would reverse that choice on every keystroke.
test("a filter matching inside a folded group says so in the head and leaves the group folded", () => {
  const api = build();
  seed(api);
  api.bugPage().status = "gone"; // only alpha's id 2 survives
  const html = api.bugPageHtml();
  assert.deepEqual(heads(html), ["alpha"], "beta has nothing left, so no beta head stands over an empty group");
  assert.deepEqual(rows(html), [], "the match is not drawn behind the reader's back: the group was not opened");
  assert.match(html, /alpha - 1 of 2 entries match, folded/, "the folded head says what the filter found inside it");
  assert.match(html, /data-bugs-page-match="1"/, "and marks itself as narrowed, so the fact is in the markup too");
  assert.match(html, /1 of 4 entries shown/, "the line counts the matching ENTRIES, not the heads");

  api.bugPageSetGroupOpen("alpha", true);
  const opened = api.bugPageHtml();
  assert.deepEqual(rows(opened), ["alpha"], "opening it draws the one entry the filter left");
  assert.match(opened, /alpha - 1 of 2 entries</, "and the head drops the 'folded' word");
});

test("a group's fold survives a filter change, and a filter that empties a project leaves no head", () => {
  const api = build();
  seed(api);
  const page = api.bugPage();
  api.bugPageSetGroupOpen("alpha", true);

  page.status = "gone";
  const narrowed = api.bugPageHtml();
  assert.deepEqual(heads(narrowed), ["alpha"], "the emptied project leaves no head, expanded or otherwise");
  assert.deepEqual(rows(narrowed), ["alpha"], "the open group still draws its one match");

  page.status = "";
  const back = api.bugPageHtml();
  assert.deepEqual(heads(back), ["alpha", "beta"], "both projects are back");
  assert.deepEqual(rows(back), ["alpha", "alpha"], "alpha is STILL open after the filter change, and beta is still folded");
});

// A store that answers a total but no per-status keys (a payload from an older build) is counted from the entries it sent
// instead, so the head never claims a project is empty.
test("without a counts record the head counts the entries it was sent", () => {
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", status: "open" }),
    entry({ id: 2, project: "alpha", status: "fixed" }),
  ];
  const html = api.bugPageHtml();
  assert.match(html, /alpha - 2 entries/);
  assert.match(html, /data-bugs-page-statuses="open:1,fixed:1"/);
});

test("the filters are drawn with the reader's choices selected", () => {
  const api = build();
  seed(api);
  const page = api.bugPage();
  page.project = "beta";
  page.severity = "idea";
  page.status = "fixed";
  const html = api.bugPageHtml();
  assert.match(html, /<option value="beta" selected>beta<\/option>/);
  assert.match(html, /<option value="idea" selected>idea<\/option>/);
  assert.match(html, /<option value="fixed" selected>fixed<\/option>/);
  assert.match(html, /1 of 4 entries shown - 2 open in the store/);
});

test("an empty answer says so rather than drawing an empty band", () => {
  const api = build();
  seed(api);
  api.bugPage().status = "wontfix";
  const html = api.bugPageHtml();
  assert.match(html, /0 of 4 entries shown/);
  assert.match(html, /no entry answers these filters - clear one to see more/);
  assert.doesNotMatch(html, /data-bugs-page-row/, "nothing is drawn as a row");
  assert.doesNotMatch(html, /bugs-page-project/, "and no heading survives over nothing");
});

// ROW 1763: ONE HEADING PER PROJECT, IN THE STORE'S ORDER. The store's order is severity first, then age, so two
// projects interleave; grouping is by first appearance and each project's entries keep the store's order under it. Both
// groups are opened here (row 1771), because a folded group draws no rows to place.
test("the headings are one per project even when the store interleaves them", () => {
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", title: "the blocker in alpha" }),
    entry({ id: 2, project: "beta", title: "the bug in beta" }),
    entry({ id: 3, project: "alpha", title: "the idea in alpha" }),
  ];
  api.bugPageSetGroupOpen("alpha", true);
  api.bugPageSetGroupOpen("beta", true);
  const html = api.bugPageHtml();
  assert.deepEqual(heads(html), ["alpha", "beta"], "two headings for three entries, in the order the store names the projects");
  assert.deepEqual(rows(html), ["alpha", "alpha", "beta"], "alpha's second entry is drawn under alpha's heading, not left behind beta's");
  assert.match(html, /3 of 3 entries shown/, "the line counts entries");
});

// ROW 1763: A SPACE IS AN OR IN THIS BOX. "scan cache" has to find the entry naming the scan AND the entry naming the
// cache, where the predicate this row replaced (`.every`) found neither unless one entry held both words.
test("the text box ORs on spaces, where the every() it replaced found nothing", () => {
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", title: "the scan refuses a second commit in one second" }),
    entry({ id: 2, project: "beta", title: "the cache is never invalidated on a rename" }),
  ];
  const page = api.bugPage();
  page.q = "scan cache";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "either word is enough, in the store's order");
  const old = api.bugPage().entries.filter((e) => "scan cache".split(/\s+/).every((w) => api.bugPageHay(e).includes(w)));
  assert.deepEqual(ids(old), [], "the AND this row replaced finds nothing in the same store");
  page.q = "cache";
  assert.deepEqual(ids(api.bugPageFiltered()), [2], "one word still narrows by that word");
  page.q = "yellow submarine";
  assert.deepEqual(ids(api.bugPageFiltered()), [], "and a word nobody wrote is nobody's");
});

// THE WORDS ARE THE PANEL'S. public/core/link-search.js is the one parser every other box reads a query with; this test
// loads it and holds the box to its rules - a case fold, a quoted phrase kept whole, a star-only term narrowing
// nothing - while the OR stays this box's own question.
test("the words are public/core/link-search.js's, asked for ANY term", async () => {
  await import("../public/core/link-search.js");
  assert.ok(globalThis.wtLinkSearch, "the panel publishes its parser on globalThis");
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", title: "a SCAN CACHE that doubles the rows" }),
    entry({ id: 2, project: "beta", title: "the cache warm-up multiplies them again" }),
  ];
  const page = api.bugPage();
  page.q = "scan cache";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "the parser folded the case and the OR found both");
  page.q = '"scan cache"';
  assert.deepEqual(ids(api.bugPageFiltered()), [1], "double quotes keep a phrase together, so only the adjacent pair matches");
  page.q = "**";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "a term of stars alone narrows nothing, which is the module's rule");
  page.q = "   ";
  assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "a box of spaces is no query at all");
});

test("without the parser loaded the box still ORs, from a whitespace split", () => {
  const saved = globalThis.wtLinkSearch;
  try {
    delete globalThis.wtLinkSearch;
    const api = build();
    api.bugPage().entries = [
      entry({ id: 1, project: "alpha", title: "the scan refuses a second commit" }),
      entry({ id: 2, project: "beta", title: "the cache is never invalidated" }),
    ];
    api.bugPage().q = "SCAN cache";
    assert.deepEqual(ids(api.bugPageFiltered()), [1, 2], "the fallback folds the case and ORs the same two words");
  } finally {
    if (saved) globalThis.wtLinkSearch = saved;
  }
});

test("the header's number is every project's open entries, and null until a count is read", () => {
  const api = build();
  assert.equal(api.bugOpenTotal(), null, "an unread count is unknown, not zero");
  api.bs.counts = new Map([
    ["alpha", { open: 2, total: 3 }],
    ["beta", { open: 1, total: 4 }],
  ]);
  assert.equal(api.bugOpenTotal(), 3);
});

test("a row is the project's own renderer, and repeats no project label of its own", () => {
  const api = build();
  const bare = api.bugPageRowHtml(entry({ id: 7, project: "gamma" }));
  assert.match(bare, /^<div class="bugs-page-row" data-bugs-page-row="gamma">/);
  assert.doesNotMatch(bare, /bugs-page-project/, "a row carries no label: the label is the group head's (queue row 1763)");
  assert.doesNotMatch(bare, /bugs-page-row-head/, "and it carries no heading: the head is a sibling, so a folded group draws rows at all");
  assert.match(bare, /<entry data-project="gamma" data-id="7"><\/entry>/, "the entry is board/bugs.js's own markup");
});

// ROW 1319: THE FORM IS DRAWN BY THE SURFACE THE PRESS WAS MADE ON. The promotion's record names it, so a press on the
// page draws the form on the row the press came from and a press in the bar draws nothing here - the two surfaces can
// never hold one form each, with the page's copy hidden under the bar's overlay.
test("the row draws the promote form only for a press made on this page", () => {
  const api = build();
  seed(api);
  // The press that opens a promotion is made on a row, so its group is open (row 1771: a folded group draws no rows).
  api.bugPageSetGroupOpen("alpha", true);
  api.bs.promoting = { project: "alpha", id: 1, fields: {}, error: "", busy: false, surface: "bar" };
  assert.doesNotMatch(api.bugPageHtml(), /data-form="1"/, "a form the bar owns is not drawn on the page");

  api.calls.length = 0;
  api.bs.promoting = { project: "alpha", id: 1, fields: { title: "t" }, error: "", busy: true, surface: "page" };
  const html = api.bugPageHtml();
  assert.match(html, /data-bugs-page-row="alpha"[\s\S]*data-form="1"/, "the row the press came from draws the form");
  const formed = api.calls.filter((c) => c.promoting);
  assert.equal(formed.length, 1, "exactly one row carries it");
  assert.equal(formed[0].project, "alpha");
  assert.equal(formed[0].id, 1);
  assert.equal(formed[0].busy, true, "a filing form is drawn busy, so its press cannot be repeated");
});
