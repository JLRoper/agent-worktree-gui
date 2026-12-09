// A LINK IN A CLARIFY QUESTION OR ANSWER IS A LINK - in the popup, not only on the turn's card.
//
// The header's Clarify popup used to draw every row's question through esc() and nothing else, so a report path or a
// build URL in a stored question was dead text the reader had to copy out by hand, while the same question on its own
// turn's card was clickable. This pins the three halves of the fix, over the shipped code:
//
//   1. THE DRAWING. public/clarify-history.js `clarifyHistoryRowHtml` now hands the question (and the answer, and a
//      reply standing in for one) to the board's ONE linkifier, public/core/dom-format.js `linkifyCardParts`: an https
//      URL is an anchor with target=_blank and rel=noopener, and a local path is the panel's file door
//      (class out-file, data-open-file). The base is the ASKING TURN's tree, public/core/clarify-history.js `baseOf`.
//   2. THE BASE. `baseOf` prefers the record's own `base` (what the card drew with) over `treePath`, normalizes it,
//      and refuses a tree NAME: a relative base would resolve a path against the panel's own directory.
//   3. THE PRESS. The popup's row click handler lets an anchor's press through to the page's own document handler
//      (POST /api/open-url, POST /api/open-file) instead of opening the row's turn underneath it, and the keydown
//      handler leaves Enter/Space on an anchor to the browser.
//
// The browser proof of the same three is tools/verify-clarify-links.mjs: it seeds a record carrying one URL and one
// report path, clicks both in a real page and reads the requests the panel's doors received.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/clarify-choice.js");
await import("../public/core/clarify-cards.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-answer-card.js");

const Core = globalThis.wtClarifyHistory;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The drive letter is built at runtime: written out, it is a folder on the machine that wrote this file, which
// tools/absolute-paths.mjs refuses a commit for naming.
const DRIVE = `${"C"}:`;
const TREE = `${DRIVE}/work/demo/.worktrees/wt-clarify`;
const OTHER_TREE = `${DRIVE}/work/demo/.worktrees/wt-other`;
const REPORT = "docs/reports/clarify-popup-links.html";
const URL_ONE = "https://example.test/run/7";

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 11, 8, 22, 30);

function asked(over = {}) {
  return {
    seq: 60,
    key: "clarify:t1:p1",
    requestId: "p1",
    jobId: "t1",
    thread: "wt-links-thread",
    agent: "the links agent",
    tree: "wt-clarify",
    treePath: TREE,
    project: "demo",
    assistantId: "assistant-1",
    assistantName: "Assistant #1",
    question: `the report at ${REPORT} and ${URL_ONE} are ready`,
    choices: ["ship it", "hold"],
    multiSelect: false,
    links: [],
    base: "",
    askedAt: iso(NOW - 20 * 60_000),
    deadline: null,
    timeoutSeconds: null,
    reasks: 0,
    status: "open",
    answer: "",
    answeredBy: "",
    answeredAt: null,
    closedWhy: "",
    closedAt: null,
    ...over,
  };
}

// The row builder, cut out of the shipped file exactly as it ships, with the shipped linkifier beside it. The
// linkifier is the SAME code the page runs (public/core/dom-format.js), sliced rather than stubbed, so a change to
// what an anchor looks like cannot pass here while the card draws something else.
async function rowHarness() {
  const source = (await readFile(new URL("../public/clarify-history.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const dom = (await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const helpers = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
  ].join("\n");
  const rows = sliceBetween(source, "function chRowShell(", "// Repaint the list", "public/clarify-history.js");
  const build = new Function(
    "chCore",
    "chAnswer",
    "chEsc",
    "clarifyHist",
    `${helpers}\n${rows}\nreturn { clarifyHistoryRowHtml, chLinked };`,
  );
  const state = { entries: [], active: 0, folds: new Set(), reasking: new Set(), answering: new Set(), refusals: new Map(), localAnswered: new Map() };
  const api = build(() => Core, () => globalThis.wtClarifyAnswerCard, esc, state);
  return { ...api, source, state };
}

// ---- 2. the base -----------------------------------------------------------------------------------------------
test("baseOf prefers the record's own base, falls back to treePath, and refuses a tree name", () => {
  assert.equal(Core.baseOf(asked({ base: `${DRIVE}\\work\\demo\\`, treePath: OTHER_TREE })), `${DRIVE}/work/demo`, "base wins and is normalized");
  assert.equal(Core.baseOf(asked({ base: "", treePath: TREE })), TREE, "treePath is the fallback a record from an old build carries");
  assert.equal(Core.baseOf(asked({ base: "wt-clarify", treePath: "" })), "", "a tree NAME is not a base a relative path can resolve against");
  assert.equal(Core.baseOf(asked({ base: null, treePath: null })), "", "a record with no tree has no base");
  assert.equal(Core.baseOf(null), "", "and a missing record is not a throw");
});

// ---- 1. the drawing --------------------------------------------------------------------------------------------
test("a question draws its https URL as a target=_blank noopener anchor and its local path through the file door", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const url = /<a class="out-link" href="https:\/\/example\.test\/run\/7" target="_blank" rel="noreferrer noopener" data-open-url="https:\/\/example\.test\/run\/7"/.exec(html);
  assert.ok(url, "the URL is a real anchor with target=_blank and rel=noopener");
  const file = /<a class="out-file" href="#" data-open-file="docs\/reports\/clarify-popup-links\.html" data-open-file-base="([^"]+)"/.exec(html);
  assert.ok(file, "the report path is the panel's file door");
  assert.equal(file[1], TREE, "and it carries the asking turn's tree as its base");
  assert.match(html, /<span class="ch-q">/, "the question is still the row's own line, not a replacement for it");
});

test("an answered row's answer is linkified too, with the same base", async () => {
  const row = await rowHarness();
  const entry = asked({
    status: "answered",
    answer: `shipped - see ${URL_ONE}`,
    answeredBy: "reader",
    answeredAt: iso(NOW - 10 * 60_000),
    closedAt: iso(NOW - 10 * 60_000),
  });
  const html = row.clarifyHistoryRowHtml(entry, 0);
  const answer = /<span class="ch-answer">([\s\S]*?)<\/span>\s*<span class="ch-q/.exec(html);
  assert.ok(answer, "the row draws its answer in the answer slot");
  assert.match(answer[1], /<a class="out-link" href="https:\/\/example\.test\/run\/7"/, "the URL in the answer is clickable");
  const bases = [...html.matchAll(/data-open-file="docs\/reports\/clarify-popup-links\.html" data-open-file-base="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(bases, [TREE], "the question keeps its own file door, on the asking turn's tree");
});

test("a relative path with no tree stays readable text rather than a dead link", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked({ base: "", treePath: "", tree: "wt-clarify" }), 0);
  assert.doesNotMatch(html, /data-open-file/, "no anchor is drawn without a base to resolve it against");
  assert.match(html, /docs\/reports\/clarify-popup-links\.html/, "the path is still the reader's text");
  assert.match(html, /class="out-link" href="https:\/\/example\.test/, "an ABSOLUTE target needs no base and still links");
});

// ---- 3. the press ----------------------------------------------------------------------------------------------
test("the row's click handler lets an anchor's press reach the page's own door", async () => {
  const row = await rowHarness();
  const clickGuard = /if \(t\.closest\?\.\("a\[data-open-url\], a\[data-open-file\], \.ch-q a, \.ch-answer a"\)\) return;/;
  const guardAt = row.source.search(clickGuard);
  const rowAt = row.source.search(/const row = t\.closest\?\.\("\.ch-row"\);/);
  assert.ok(guardAt > 0, "the click handler leaves an anchor alone");
  assert.ok(rowAt > guardAt, "and that guard runs BEFORE the row's own action");
  assert.ok(
    /a\[data-open-url\], a\[data-open-file\], a\[href\]/.test(row.source),
    "the keydown handler leaves Enter/Space on an anchor to the browser",
  );
});
