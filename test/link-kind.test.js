// The Links section's classifier: public/core/link-kind.js, pinned against a TABLE OF REAL URLS.
//
// WHY THIS FILE EXISTS. The Add-link form pre-fills the kind chip from the url, and a wrong pre-fill is worse than none:
// it is a confirmation dialog that already answered. Every rule the section promises is one row here - a pull path, a
// Jira host, a Jira `/browse/` path on a host that is not called jira, a wiki/docs host, a docs PATH, and the honest
// `unknown` for everything else - so a rewrite of the regexes has to keep the whole table true.
//
// The module is a classic script published on globalThis (`wtLinkKind`), loaded by public/index.html before
// assistant.js; this file imports it directly, the same load contract test/initiative-fold.test.js uses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

await import("../public/core/link-kind.js");
const linkKind = globalThis.wtLinkKind;

const KINDS = ["ticket", "documentation", "pull request", "unknown"];

test("the module publishes the four kinds, their labels and the classifier", () => {
  assert.ok(linkKind, "public/core/link-kind.js publishes globalThis.wtLinkKind");
  assert.deepEqual(linkKind.KINDS, KINDS);
  assert.deepEqual(Object.keys(linkKind.LABELS).sort(), KINDS.slice().sort());
  assert.equal(typeof linkKind.kindOf, "function");
  assert.equal(typeof linkKind.labelOf, "function");
  for (const kind of KINDS) assert.ok(linkKind.LABELS[kind], `${kind} has a label`);
});

// THE TABLE. Each row is a url a reader would really file, and the answer the form must pre-fill. The three from the
// row: this repo's pull request, a Jira ticket, a Confluence page - plus the shapes around them (Bitbucket Server's
// pull-requests path, GitLab's merge_requests, a self-hosted wiki, a docs.google.com page) and the honest unknowns.
const TABLE = [
  // PULL REQUESTS - the path names it, on any host that grew one.
  ["https://github.com/JLRoper/agent-worktree-gui/pull/980", "pull request"],
  ["https://github.com/JLRoper/agent-worktree-gui/pull/980/files", "pull request"],
  ["https://github.com/JLRoper/agent-worktree-gui/pulls", "unknown"],
  ["https://bitbucket.prog.sefl.com/projects/DMR/repos/menu/pull-requests/4/overview", "pull request"],
  ["https://gitlab.example.test/group/app/-/merge_requests/17", "pull request"],

  // TICKETS - a jira host, or the /browse/ path on a host that is not called jira.
  ["https://jira.prog.sefl.com/browse/DMR-39015", "ticket"],
  ["https://jira.company.test/secure/Dashboard.jspa", "ticket"],
  ["https://issues.example.test/browse/OPS-12", "ticket"],

  // DOCUMENTATION - a confluence/wiki/docs host, or a wiki/docs/display path.
  ["https://confluence.prog.sefl.com/display/MENU/Okta+login", "documentation"],
  ["https://wiki.prog.sefl.com/pages/viewpage.action?pageId=42", "documentation"],
  ["https://docs.google.com/document/d/abc123/edit", "documentation"],
  ["https://example.test/wiki/getting-started", "documentation"],
  ["https://example.test/docs/deploy/", "documentation"],
  ["https://confluence.example.test/pages/viewpage.action?pageId=7", "documentation"],

  // UNKNOWN - an ordinary site, a bare host, a word that looks like a path but is not one, and a non-http scheme.
  ["https://example.test/", "unknown"],
  ["https://example.test/blog/why-we-moved-to-okta", "unknown"],
  ["https://example.test/pull-requests-guidance", "unknown"],
  ["https://jira-notes.example.test/page", "unknown"],
  ["mailto:someone@example.test", "unknown"],
  ["file:///etc/passwd", "unknown"],
  ["not a url at all", "unknown"],
  ["", "unknown"],
];

test("the classifier answers the table - a pull path, a jira host or /browse/, a wiki/docs host or path, else unknown", () => {
  for (const [url, want] of TABLE) {
    assert.equal(linkKind.kindOf(url), want, `${url} -> ${want}`);
  }
});

test("a non-http url is unknown here and refused by the store: the classifier is not the guard", () => {
  for (const url of ["javascript:alert(1)", "file:///srv/app/config", "ftp://example.test/a"]) assert.equal(linkKind.kindOf(url), "unknown");
  // The store's own refusal is named in lib/initiatives.js; this file only proves the page cannot pre-fill a kind that
  // would make a bad url look filed.
  const store = readFileSync(new URL("../lib/initiatives.js", import.meta.url), "utf8");
  assert.match(store, /a link has to be an http\(s\) url/);
});

test("the labels are the words the chips are drawn with, and an unknown value falls back to Unknown", () => {
  assert.equal(linkKind.labelOf("ticket"), "Ticket");
  assert.equal(linkKind.labelOf("documentation"), "Documentation");
  assert.equal(linkKind.labelOf("pull request"), "Pull request");
  assert.equal(linkKind.labelOf("unknown"), "Unknown");
  assert.equal(linkKind.labelOf("epic"), "Unknown");
  assert.equal(linkKind.labelOf(undefined), "Unknown");
});

test("index.html loads the classifier before assistant.js, which is the one caller of its pre-fill", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const core = html.indexOf("/core/link-kind.js");
  const assistant = html.indexOf('/assistant.js"');
  assert.ok(core > 0, "the script tag is in the page");
  assert.ok(assistant > core, "the classifier is loaded before assistant.js");
});

// ---- ONE KIND TO COLOUR, DRAWN BY BOTH SURFACES (row 886) ------------------------------------------
//
// The reader's ask: the Links tab's kind chip must read the same colour as the initiative pane's chip for the same
// kind. The map is HERE, beside the classifier, and both renderers write it as an inline style - so this test proves
// three things a later edit must keep true: every kind has a tone, no two kinds share one, and BOTH surfaces call the
// one function that draws it. The four colour rules that used to live in initiatives.css are gone, and that is
// asserted too: a second copy in a sheet is exactly the drift the row exists to end.
test("every kind has its own colour, and a foreign kind falls back to unknown's", () => {
  const TONES = linkKind.TONES;
  assert.deepEqual(Object.keys(TONES).sort(), KINDS.slice().sort(), "one tone per kind, no fifth");
  const signatures = KINDS.map((kind) => JSON.stringify(TONES[kind]));
  assert.equal(new Set(signatures).size, KINDS.length, "no two kinds draw the same colour");
  for (const kind of KINDS) {
    assert.match(TONES[kind].color, /^(#[0-9a-f]{6}|var\(--[\w-]+\))$/i, `${kind}'s ink is a colour or a token`);
    assert.ok(TONES[kind].background, `${kind} has a background`);
    assert.ok(TONES[kind].border, `${kind} has a border`);
  }
  assert.deepEqual(linkKind.toneOf("epic"), TONES.unknown, "a foreign kind is not a fifth colour");
  assert.deepEqual(linkKind.toneOf(undefined), TONES.unknown);
  assert.equal(TONES.unknown.dashed, true, "unknown is dashed: a prompt to fix the url, not a settled filing");
});

test("the chip's style is one function, and it carries the tone's colour, background and border", () => {
  assert.equal(linkKind.chipStyle("ticket"), "color:#9ecbff;background:rgba(56, 139, 253, 0.12);border-color:rgba(56, 139, 253, 0.38)");
  assert.equal(linkKind.chipStyle("pull request"), "color:#ffd7a8;background:rgba(210, 153, 34, 0.12);border-color:rgba(210, 153, 34, 0.4)");
  assert.match(linkKind.chipStyle("unknown"), /border-style:dashed$/, "unknown's border is dashed");
  assert.equal(linkKind.chipStyle("epic"), linkKind.chipStyle("unknown"), "a foreign kind draws as unknown");
});

test("BOTH surfaces draw the one map: the initiative pane's chip and the Links tab's chip", () => {
  const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
  // The one helper the two renderers read the map through.
  assert.match(assistant, /const linkKindStyle = \(kind\) => .*wtLinkKind\.chipStyle/, "the page reads the classifier's chipStyle");
  // The pane's DISPLAY chip and the tab's DISPLAY chip each write it onto the chip. The form pickers are a third and
  // fourth caller of `linkKindClass` only, which is why the count is pinned: a new display chip must come here.
  const drawn = assistant.match(/style="\$\{esc\(linkKindStyle\(link\.kind\)\)\}"/g) || [];
  assert.equal(drawn.length, 2, `one style at each surface, found ${drawn.length}`);
  const pane = assistant.indexOf('<span class="chip init-link-chip ${linkKindClass(link.kind)}"');
  const tab = assistant.indexOf('<span class="chip links-kind ${linkKindClass(link.kind)}"');
  assert.ok(pane > 0 && tab > 0, "both display chips exist");
  assert.ok(assistant.indexOf("linkKindStyle(link.kind)", pane) > pane && assistant.indexOf("linkKindStyle(link.kind)", pane) < pane + 260, "the pane's chip draws the map");
  assert.ok(assistant.indexOf("linkKindStyle(link.kind)", tab) > tab && assistant.indexOf("linkKindStyle(link.kind)", tab) < tab + 260, "the tab's chip draws the map");
});

test("the sheets carry no second copy of the kind colours", () => {
  const sheets = ["../public/initiatives.css", "../public/panes.css"].map((rel) => readFileSync(new URL(rel, import.meta.url), "utf8"));
  for (const css of sheets) {
    assert.doesNotMatch(css, /\.init-link-chip\.is-(ticket|documentation|pull-request|unknown)\s*\{[^}]*color:/, "no sheet colours the pane's chip any more");
    assert.doesNotMatch(css, /\.links-kind\.is-(ticket|documentation|pull-request|unknown)\s*\{[^}]*color:/, "no sheet colours the tab's chip either");
  }
});
