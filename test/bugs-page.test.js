// THE GLOBAL BUGS PAGE'S DECIDING HALF: the three filters the reader named, the line, and the rows.
//
// The browser gestures (the button, a filter change, Escape) are proved by tools/verify-bugs-slice.mjs against a real
// panel. What this file pins is the half that DECIDES what is on the page:
//
//   1. `bugPageFiltered` narrows by project, by severity and by status - each on its own, and together;
//   2. the page's markup carries all three selects and one row per surviving entry, each row naming its project;
//   3. the line says how much of the store the filters leave, and an empty answer says so instead of drawing nothing;
//   4. `bugOpenTotal` is the header button's number: every project's open entries summed, and NULL until a count has
//      been read (an unknown count is not a clean fleet).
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
  bugPageGroupHeadHtml, bugPageHay, bugPageQueryHit, bugPageLineText, bugPageListHtml, bugPageHtml };`,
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

test("the page draws three selects, every surviving row, and ONE heading per project", () => {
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
  assert.equal([...html.matchAll(/data-bugs-page-row="([^"]+)"/g)].length, 4, "every entry is drawn once");
  assert.match(html, /data-bugs-page-row="alpha"/);
  assert.match(html, /data-bugs-page-row="beta"/);
  // ROW 1763: the light-blue name is a GROUP HEAD now. Two projects, two headings - not one per entry - and each head
  // is the same `bugs-page-project` span the row used to carry, with its count.
  const heads = [...html.matchAll(/data-bugs-page-head="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(heads, ["alpha", "beta"], "one heading per project, in the order the store names them");
  assert.equal([...html.matchAll(/<span class="bugs-page-project mono"/g)].length, 2, "the blue span is drawn twice over four entries");
  assert.match(html, /<span class="bugs-page-project mono"[^>]*>alpha - 2 entries<\/span>/, "the heading carries the project's count");
  assert.match(html, /4 of 4 entries shown - 2 open in the store/, "the line counts what the store holds and what the filters leave");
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
// projects interleave; grouping is by first appearance and each project's entries keep the store's order under it.
test("the headings are one per project even when the store interleaves them", () => {
  const api = build();
  api.bugPage().entries = [
    entry({ id: 1, project: "alpha", title: "the blocker in alpha" }),
    entry({ id: 2, project: "beta", title: "the bug in beta" }),
    entry({ id: 3, project: "alpha", title: "the idea in alpha" }),
  ];
  const html = api.bugPageHtml();
  assert.deepEqual(
    [...html.matchAll(/data-bugs-page-head="([^"]+)"/g)].map((m) => m[1]),
    ["alpha", "beta"],
    "two headings for three entries, in the order the store names the projects",
  );
  assert.deepEqual(
    [...html.matchAll(/data-bugs-page-row="([^"]+)"/g)].map((m) => m[1]),
    ["alpha", "alpha", "beta"],
    "alpha's second entry is drawn under alpha's heading, not left behind beta's",
  );
  assert.match(html, /3 of 3 entries shown/, "the line counts entries");
});

test("a group the filters emptied draws no heading, and its count says how much is hidden", () => {
  const api = build();
  seed(api);
  api.bugPage().status = "gone"; // only alpha's id 2 survives
  const html = api.bugPageHtml();
  assert.deepEqual(
    [...html.matchAll(/data-bugs-page-head="([^"]+)"/g)].map((m) => m[1]),
    ["alpha"],
    "beta has nothing left, so no beta heading stands over an empty group",
  );
  assert.match(html, /alpha - 1 of 2 entries/, "the head says what the filter left of the project and what the project holds");
  assert.match(html, /1 of 4 entries shown/, "the line counts ENTRIES, not headings");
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

test("a row is the project's own renderer, and carries a heading only when it is its group's first", () => {
  const api = build();
  const bare = api.bugPageRowHtml(entry({ id: 7, project: "gamma" }));
  assert.match(bare, /^<div class="bugs-page-row" data-bugs-page-row="gamma">/);
  assert.doesNotMatch(bare, /bugs-page-project/, "a row under a heading repeats nothing - the label is the head's");
  assert.match(bare, /<entry data-project="gamma" data-id="7"><\/entry>/, "the entry is board/bugs.js's own markup");

  const head = api.bugPageRowHtml(entry({ id: 7, project: "gamma" }), { head: { drawn: 3, held: 9 } });
  assert.match(
    head,
    /<span class="bugs-page-project mono" data-bugs-page-head="gamma"[^>]*>gamma - 3 of 9 entries<\/span>/,
    "the first row draws the group's heading, with what the filters left and what the store holds",
  );
});

// ROW 1319: THE FORM IS DRAWN BY THE SURFACE THE PRESS WAS MADE ON. The promotion's record names it, so a press on the
// page draws the form on the row the press came from and a press in the bar draws nothing here - the two surfaces can
// never hold one form each, with the page's copy hidden under the bar's overlay.
test("the row draws the promote form only for a press made on this page", () => {
  const api = build();
  seed(api);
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
