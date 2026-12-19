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
  const api = new Function(
    "esc",
    "bugState",
    "bugEntryHtml",
    "BUG_SEVERITIES",
    "BUG_STATUSES",
    `${region}
return { bugPage, bugOpenTotal, bugPageMatches, bugPageFiltered, bugPageProjects, bugPageOptions, bugPageRowHtml,
  bugPageLineText, bugPageListHtml, bugPageHtml };`,
  )(esc, () => bs, (project, entry) => `<entry data-project="${project}" data-id="${entry.id}"></entry>`, BUG_SEVERITIES, BUG_STATUSES);
  return { ...api, bs };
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

test("the page draws three selects, every surviving row, and each row names its project", () => {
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
  assert.match(html, /<span class="bugs-page-project mono"[^>]*>alpha<\/span>/, "the row says which project the entry is in");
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

test("a row is the project's own renderer, wrapped in the project's name", () => {
  const api = build();
  const html = api.bugPageRowHtml(entry({ id: 7, project: "gamma" }));
  assert.match(html, /^<div class="bugs-page-row" data-bugs-page-row="gamma">/);
  assert.match(html, /<span class="bugs-page-project mono"[^>]*>gamma<\/span>/);
  assert.match(html, /<entry data-project="gamma" data-id="7"><\/entry>/, "the entry is board/bugs.js's own markup");
});
