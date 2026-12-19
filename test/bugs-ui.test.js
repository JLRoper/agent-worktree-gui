// THE BUG LIST'S PAGE HALF, sliced out of public/board/bugs.js and driven against fixtures.
//
// The browser gestures (the press, the select, the form's write) are proved by the panel's own end-to-end walk and by
// the captures at 1440 and 390. What this file pins is the half that DECIDES anything:
//
//   1. `bugOrder` is the store's order - severity rank, then age, then id - so a list cannot read two ways;
//   2. `bugPrefill` turns an entry into the queue's own add fields, with the repro kept as SEPARATE STEPS, one per line
//      (queue row 1286), and `bugPromoteBody` / `bugPromoteRecord` name the row and the assistant the second write needs;
//   3. the entry markup carries the repro verbatim in a pre, an anchor for a url link and a plain path for a file, the
//      status select with the entry's state selected, and one promote action - replaced by the row it became once the
//      entry is promoted;
//   4. the chip counts OPEN only, and the bar draws the open count, the total and the one-line create call a worker brief
//      quotes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegions } from "../tools/panel-testkit.mjs";

const source = readFileSync(new URL("../public/board/bugs.js", import.meta.url), "utf8");
const region = sliceRegions(source, "the bugs section");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// The page's own age formatter, cut down to the one fact the markup carries: it is never empty.
const relTime = () => "3h";

const build = () => {
  const pageState = { projects: new Map([["demo-repo", { name: "demo-repo" }]]), bugs: undefined };
  const api = new Function(
    "esc",
    "relTime",
    "state",
    "barsOf",
    `${region}
return { bugState, bugRank, bugOrder, bugCountsOf, bugOpenCount, bugChipSig, bugChipHtml, bugChipTitle, bugSeverityLabel,
  bugLinkHtml, bugFoundLine, bugStatusChoices, bugStatusOptions, bugAnchorHtml, bugCheckHtml, bugNotesHtml, bugNoteFormHtml,
  bugRowsLine, bugPrefill, bugPromoteBody, bugPromoteRecord, bugResearchBody, bugResearchRecord, bugEntryHtml, bugPromoteHtml,
  bugsBarHtml, bugsBarOpen, BUG_SEVERITIES, BUG_STATUSES };`,
  )(esc, relTime, pageState, (name) => (name === "demo-repo" ? ["bugs"] : []));
  return { ...api, pageState };
};

const entry = (over = {}) => ({
  id: 1,
  project: "demo-repo",
  title: "the save button answers 404 on the second press",
  body: "first press saves; the second answers 404",
  repro: "1. open /settings\n2. press save\n3. press save again\n   -> 404",
  severity: "blocker",
  status: "open",
  author: "assistant-2",
  anchor: { file: "public/board/bugs.js", snippet: 'const want = String(current || "open").toLowerCase();', commit: "56620aa3f9d3" },
  check: null,
  notes: [],
  research: null,
  found_by: { assistant: "assistant-2", row: "1248", thread: "wtgui-x", jobId: null },
  found_at: { at: "2026-12-19T01:00:00.000Z", commit: "56620aa3f9d3", build: "3.24.2" },
  links: [
    { label: "the capture", url: "https://example.invalid/capture.png", path: null },
    { label: "report", url: null, path: "docs/reports/second-press.html" },
  ],
  rowId: null,
  rowAssistant: null,
  createdAt: "2026-12-19T01:00:00.000Z",
  updatedAt: "2026-12-19T01:00:00.000Z",
  ...over,
});

test("the page's order is the store's order: severity, then age, then id", () => {
  const { bugOrder } = build();
  const list = [
    { id: 4, severity: "idea", createdAt: "2026-01-01T00:00:00.000Z" },
    { id: 3, severity: "clunky", createdAt: "2026-01-03T00:00:00.000Z" },
    { id: 2, severity: "blocker", createdAt: "2026-02-01T00:00:00.000Z" },
    { id: 1, severity: "blocker", createdAt: "2026-01-01T00:00:00.000Z" },
    { id: 5, severity: "nonsense", createdAt: "2025-01-01T00:00:00.000Z" },
  ];
  assert.deepEqual(bugOrder(list).map((b) => b.id), [1, 2, 3, 4, 5], "an unknown severity sorts last, never above a blocker");
});

test("the pre-fill is the entry's own words, and the queue body is the add route's", () => {
  const { bugPrefill, bugPromoteBody, bugPromoteRecord } = build();
  const fields = bugPrefill(entry());
  assert.equal(fields.title, "the save button answers 404 on the second press");
  // THE STEPS STAY SEPARATE ITEMS (queue row 1286): the body is one line, the repro is its own block, and every step
  // keeps its own line and its own indentation - so the row a worker opens lists the steps rather than one sentence.
  assert.equal(
    fields.detail,
    "first press saves; the second answers 404\nrepro:\n1. open /settings\n2. press save\n3. press save again\n   -> 404",
    "the repro keeps each step on its own line, under a repro heading",
  );
  assert.equal(fields.files, "", "files are not guessed from links");

  const body = bugPromoteBody("demo-repo", entry(), { ...fields, files: "lib/a.js, public/b.js", assistant: "assistant-2" });
  assert.deepEqual(body, {
    assistantId: "assistant-2",
    action: "add",
    by: "the bug list",
    project: "demo-repo",
    title: fields.title,
    detail: fields.detail,
    files: ["lib/a.js", "public/b.js"],
  });

  const record = bugPromoteRecord("demo-repo", entry(), { id: 1249 }, "assistant-2");
  assert.deepEqual(record, { project: "demo-repo", id: 1, status: "promoted", rowId: 1249, rowAssistant: "assistant-2", by: "reader" });
});

test("one entry: the repro verbatim, the links, the status control and the one promotion", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml("demo-repo", entry(), { promoting: null, busy: false, assistants: [{ id: "assistant-2", name: "Assistant #2" }] });
  assert.match(html, /^<details class="bug-entry sev-blocker status-open" data-bug-id="1"/);
  assert.match(html, /<span class="bug-sev">blocker<\/span>/);
  assert.match(html, /the save button answers 404 on the second press/);
  assert.ok(html.includes("1. open /settings\n2. press save\n3. press save again\n   -&gt; 404"), "the repro is in a pre, verbatim");
  assert.match(html, /<a class="bug-link" href="https:\/\/example\.invalid\/capture\.png"/);
  assert.match(html, /<span class="bug-link bug-path mono"[^>]*>report: docs\/reports\/second-press\.html<\/span>/, "a path is drawn, never fetched");
  assert.match(html, /found by assistant-2 under row 1248 on 56620aa3f9d3 build 3\.24\.2/);
  assert.match(html, /data-bug-status="demo-repo" data-bug-id="1"/);
  assert.match(html, /<option value="open" selected>open<\/option>/, "the entry's own state is the selected one");
  for (const state of ["open", "fixed", "wontfix", "promoted"]) assert.ok(html.includes(`<option value="${state}"`), `the control offers ${state}`);
  assert.doesNotMatch(html, /<option value="gone"/, "gone is not a state a caller may set by hand");
  assert.match(html, /data-bug-promote="demo-repo" data-bug-id="1"/);
  assert.match(html, /Promote to a row/);
  assert.doesNotMatch(html, /data-bug-promote-form/, "the form is closed until the action is pressed");

  // The anchor is the freshness: the file and commit, then the quoted lines, and no age badge anywhere.
  assert.match(html, /public\/board\/bugs\.js at 56620aa3f9d3/, "the anchor names the file and the commit");
  assert.ok(html.includes("const want = String(current || &quot;open&quot;).toLowerCase();"), "the snippet is quoted verbatim");
  assert.doesNotMatch(html, /bug-age/, "the age badge is gone");
  assert.doesNotMatch(html, /\b\d+[smhd] old\b/, "no relative age is drawn anywhere on the entry");
  assert.match(html, /not checked/, "an entry that was never rechecked says so, rather than implying freshness");
  assert.match(html, /data-bug-recheck="demo-repo" data-bug-id="1"/, "one press re-reads the working tree");
  assert.match(html, /data-bug-research="demo-repo" data-bug-id="1"/, "one press files the research row");
  assert.match(html, /data-bug-note-text="demo-repo" data-bug-id="1"/, "anybody may append a note");
  assert.match(html, /data-bug-note-send="demo-repo" data-bug-id="1"/);
});

test("an entry with no anchor says so and offers no recheck", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml("demo-repo", entry({ anchor: null }));
  assert.match(html, /no anchor - this entry was filed without the file and snippet it was seen in, so it cannot be rechecked/);
  assert.doesNotMatch(html, /data-bug-recheck="demo-repo"/, "there is nothing to re-read");
  assert.match(html, /<button type="button" class="bug-recheck" disabled/, "the press is drawn disabled, not hidden: the reason is in its title");
});

test("a gone entry is greyed, keeps the check's own evidence, and offers the gone state", () => {
  const { bugEntryHtml } = build();
  const check = {
    at: "2026-12-19T03:00:00.000Z",
    by: "reader",
    state: "gone",
    file: "src/gone.js",
    line: 0,
    head: "7b4c474",
    output: 'rechecked 2026-12-19T03:00:00.000Z by reader\nanchor src/gone.js on commit 56620aa\nread src/gone.js (1 lines): the snippet is not in it\nsearch: git grep -F -n -I -- "const VANISHED = 1;"\nsearch: no match in the working tree (git grep exit 1)\nanswer: gone',
  };
  const html = bugEntryHtml("demo-repo", entry({ status: "gone", check }));
  assert.match(html, /class="bug-entry sev-blocker status-gone"/, "the entry keeps its place in the list, greyed by its status");
  assert.match(html, /<span class="bug-status">gone<\/span>/);
  assert.match(html, /checked: gone/, "the summary carries the check's answer");
  assert.match(html, /bug-check state-gone/, "the evidence block is the gone state's own");
  assert.ok(html.includes("answer: gone"), "the check's output is stored and drawn as the evidence");
  assert.ok(html.includes("search: no match in the working tree (git grep exit 1)"));
  assert.match(html, /<option value="gone" selected>gone<\/option>/, "the state the entry holds is offered by its own control");
  assert.doesNotMatch(html, /data-bug-research="demo-repo"/, "a gone entry has nothing left for a research row to check");
});

test("notes are appended with their authors, and the entry's own words are untouched", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml(
    "demo-repo",
    entry({
      notes: [
        { at: "2026-12-19T03:10:00.000Z", by: "assistant-3", text: "I disagree: the dialog does close on Escape" },
        { at: "2026-12-19T03:11:00.000Z", by: "reader", text: "checked on 3.24.2 as well" },
      ],
    }),
  );
  assert.match(html, /<span class="bug-label">notes<\/span>/);
  assert.match(html, /<span class="bug-note-by mono"[^>]*>assistant-3<\/span><span class="bug-note-text">I disagree: the dialog does close on Escape<\/span>/);
  assert.match(html, /<span class="bug-note-by mono"[^>]*>reader<\/span>/);
  assert.match(html, /the save button answers 404 on the second press/, "the title the finder wrote is still the title");
  assert.match(html, /first press saves; the second answers 404/, "and the body is still the finder's");
});

test("the research body states the kind, names the anchor file and carries the bug", () => {
  const { bugResearchBody, bugResearchRecord } = build();
  const body = bugResearchBody("demo-repo", entry(), "assistant-2");
  assert.equal(body.action, "add");
  assert.equal(body.kind, "research", "a check is a research tree, not an implementation one");
  assert.equal(body.project, "demo-repo");
  assert.equal(body.assistantId, "assistant-2");
  assert.equal(body.title, "research: the save button answers 404 on the second press");
  assert.deepEqual(body.files, ["public/board/bugs.js"], "the row names the file the anchor points at");
  assert.match(body.detail, /anchor: public\/board\/bugs\.js at 56620aa3f9d3 - quoted: const want = String\(current \|\| "open"\)\.toLowerCase\(\);/);
  assert.match(body.detail, /bug #1 in demo-repo/);
  // The RESEARCH row keeps the same separate steps (queue row 1286): its repro block is the promote path's own.
  assert.match(body.detail, /repro:\n1\. open \/settings\n2\. press save\n3\. press save again/);
  assert.ok(!/ ; /.test(body.detail), "no step is joined to the next with a separator: each keeps its own line");

  const record = bugResearchRecord("demo-repo", entry(), { id: 4242 }, "assistant-2");
  assert.deepEqual(record, { project: "demo-repo", id: 1, researchRowId: 4242, researchRowAssistant: "assistant-2", by: "reader" });
});

test("a research row already recorded is drawn on the entry instead of a second press", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml("demo-repo", entry({ research: { rowId: "4242", rowAssistant: "assistant-2", at: "2026-12-19T03:00:00.000Z", by: "reader" } }));
  assert.match(html, /research row 4242 in assistant-2/);
  assert.match(html, /research: row 4242/);
  assert.doesNotMatch(html, /data-bug-research="demo-repo"/, "one check per entry");
});

test("a promoted entry names the row it became, and offers no second promotion", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml("demo-repo", entry({ status: "promoted", rowId: "1249", rowAssistant: "assistant-2" }));
  assert.match(html, /row 1249 in assistant-2/, "the summary carries the row");
  assert.match(html, /promoted: row 1249/);
  assert.doesNotMatch(html, /data-bug-promote="demo-repo"/, "one promotion, and no second one");
  assert.doesNotMatch(html, /data-bug-promote-form/);
});

test("an entry with no repro says so rather than pretending it has steps", () => {
  const { bugEntryHtml } = build();
  const html = bugEntryHtml("demo-repo", entry({ repro: "" }));
  assert.match(html, /the finder wrote no steps - ask for them before promoting this one/);
  assert.doesNotMatch(html, /<pre class="mono"><\/pre>/);
});

test("the promote form is pre-filled from the entry, with the found-by assistant selected", () => {
  const { bugEntryHtml, bugState } = build();
  bugState().assistants = [
    { id: "assistant-1", name: "Assistant #1" },
    { id: "assistant-2", name: "Assistant #2" },
  ];
  const html = bugEntryHtml("demo-repo", entry(), { promoting: { project: "demo-repo", id: 1, fields: bugPrefillOf(entry()) } });
  assert.match(html, /data-bug-promote-form="demo-repo" data-bug-id="1"/);
  assert.match(html, /<option value="assistant-2" selected>Assistant #2<\/option>/, "the finder's queue is the default");
  assert.match(html, /data-bug-promote-title="demo-repo" value="the save button answers 404 on the second press"/);
  // THE DETAIL BOX IS A TEXTAREA (queue row 1286): an input cannot hold a line break, so a pre-filled repro would be
  // flattened by the control before the reader ever pressed File the row.
  assert.match(html, /<textarea[^>]*data-bug-promote-detail="demo-repo"[^>]*>/, "the detail is a textarea");
  assert.ok(!/<input[^>]*data-bug-promote-detail/.test(html), "and not the one-line input it used to be");
  assert.match(html, /<textarea[^>]*>first press saves; the second answers 404\s+repro:\s+1\. open \/settings/, "pre-filled with the body and the step list");
  assert.match(html, /data-bug-promote-file="demo-repo" data-bug-id="1"/);
});

test("a form opened on the global page is not drawn in the bar behind it (row 1319)", () => {
  const { bugsBarHtml, bugState } = build();
  bugState().assistants = [{ id: "assistant-2", name: "Assistant #2" }];
  bugState().views.set("demo-repo", { loading: false, entries: [entry()], error: "", at: Date.now() });
  bugState().promoting = { project: "demo-repo", id: 1, fields: bugPrefillOf(entry()), error: "", busy: false, surface: "page" };
  const onPage = bugsBarHtml("demo-repo");
  assert.doesNotMatch(onPage, /data-bug-promote-form/, "the page's press draws no hidden copy of the form in the bar");
  assert.match(onPage, /data-bug-promote="demo-repo"/, "the entry still offers its own Promote press");

  bugState().promoting = { ...bugState().promoting, surface: "bar" };
  assert.match(bugsBarHtml("demo-repo"), /data-bug-promote-form="demo-repo"/, "a bar press still opens the form in the bar");
});

// A local copy of the pre-fill, so the promoting fixture above is the same shape the page keeps: the body on one line,
// then a repro block with one step per line (queue row 1286).
function bugPrefillOf(rec) {
  const steps = rec.repro.split(/\r?\n/).map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim());
  return {
    title: rec.title,
    detail: [rec.body, steps.length ? `repro:\n${steps.join("\n")}` : ""].filter(Boolean).join("\n"),
    files: "",
  };
}

test("the chip counts open only, and says when its count has not been read", () => {
  const { bugState, bugChipHtml, bugOpenCount } = build();
  const before = bugChipHtml("demo-repo");
  assert.match(before, /bugs: \?/, "no read yet is an honest question mark, not a zero");
  assert.match(before, /no-count/);

  bugState().counts = new Map([["demo-repo", { open: 2, total: 5, promoted: 1, fixed: 2, wontfix: 0 }]]);
  bugState().countsAt = Date.now();
  assert.equal(bugOpenCount("demo-repo"), 2);
  const after = bugChipHtml("demo-repo");
  assert.match(after, /bugs: 2/);
  assert.match(after, /has-bugs/);
  assert.match(after, /aria-expanded="true"/, "the bar is open in this fixture's bar list");
  assert.match(after, /2 open, 5 in the list, 1 promoted to rows, 2 fixed/);
});

test("the bar draws the line, the entries in order, and the one-line create call", () => {
  const { bugState, bugsBarHtml } = build();
  bugState().counts = new Map([["demo-repo", { open: 2, total: 3 }]]);
  bugState().views.set("demo-repo", {
    loading: false,
    error: "",
    entries: [
      entry({ id: 1, severity: "blocker", title: "the blocker" }),
      entry({ id: 2, severity: "clunky", title: "the clunky one" }),
      entry({ id: 3, severity: "idea", title: "the idea" }),
    ],
  });
  const html = bugsBarHtml("demo-repo");
  assert.match(html, /data-bugs-bar="demo-repo"/);
  assert.match(html, /2 open, 3 in the list - severity first, then age/);
  assert.match(html, /POST \/api\/bugs \{project, title, body, repro, severity, found_by\}/);
  const order = [...html.matchAll(/<details class="bug-entry[^"]*" data-bug-id="(\d+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["1", "2", "3"]);
  assert.match(html, /data-bugs-reload="demo-repo"/);
  assert.match(html, /data-bugs-close="demo-repo"/);
});

test("a project with no list draws nothing, so a closed bar leaves no band", () => {
  const { bugsBarHtml } = build();
  assert.equal(bugsBarHtml("another-repo"), "");
});
