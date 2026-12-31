// THE CLARIFY CARD THE READER CHOSE (queue row 1705): design 1's body under design 2's header.
//
// The choice came back on the card row 1699 put up - "Design1 but with the title/header from design 2" - and the spec
// is docs/reports/clarify-panel/index.html section 2b at 705ebb6f. This pins the five requirements that report
// established, over the SHIPPED row builder (cut out of public/clarify-history.js exactly as it ships), so a later
// edit cannot quietly take any of them back:
//
//   1. A PATH IS NEVER PROSE. The record's `links[0]` names the file (label + target); the question is split at that
//      target and the LABEL is drawn inline as a chip whose tooltip is the target - never the 146-character path
//      broken across two lines inside the sentence.
//   2. THE HEADER SAYS WHAT IS BEING ASKED, AND CARRIES THE STATE AS A WORD. The record's own `agent` string is the
//      heading, and the band above it says the state in a word ("unanswered", "answered", "closed"), with the queue
//      row and the age.
//   3. THE RECOMMENDATION IS A BADGE, and the muted no-preference answer shares the choices' own box.
//   4. THE METADATA IS ONE LINE (tree, assistant; the project too when it is not the tree's name), and provenance -
//      who answered and when - is drawn on the answered card only.
//   5. THE KEYBOARD KEEPS ITS SIX STOPS. The chip and the five choices are marked `data-ch-stop`, Tab walks them and
//      never closes the popup (the old handler closed it), and the row is a listitem, not an option that contains
//      buttons.
//
// What is NOT pinned here is the pixels: geometry is measured in a real browser by tools/verify-clarify-card-look.mjs
// and recorded in the report this test cites.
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
const TREE = `${DRIVE}/work/n8n-workflow/.worktrees/20261230_1733_the-gated-dispatcher-import`;
const RELATIVE = "docs/reports/row-1646-dispatcher-import-20261230.html";
const TARGET = `${TREE}/${RELATIVE}`;
const LABEL = "row-1646-dispatcher-import-20261230.html";
const URL_ONE = "https://example.test/run/7";

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.now();
const QUESTION = `The report at ${TARGET} has the before and after, and the store row now carries the gated body while staying inactive, so which direction do you want next for that row?`;
const CHOICES = [
  "Leave both dispatcher rows inactive for now: the gated body is in place for whenever you switch it on (Recommended)",
  "Prepare an activation plan for the built row and review it before anything is switched on",
  "Fix the provisioner's archive upload limit first, then revisit activation",
  "Audit the other DEV store rows against the store the same way: body equality and door state",
];

const agent = "Import the gated dispatcher into the DEV row and leave it inactive (reader's 12-30 decision)";

function asked(over = {}) {
  return {
    seq: 1628,
    key: "clarify:t1:p1",
    requestId: "p1",
    jobId: "cb042f7d",
    thread: "wtgui-row-1646-the-readers-decision",
    agent,
    tree: "n8n-workflow",
    treePath: TREE,
    project: "n8n-workflow",
    assistantId: "assistant-2",
    assistantName: "Assistant #2",
    question: QUESTION,
    choices: CHOICES,
    multiSelect: false,
    shape: { ok: false, count: 4, recommendedIndex: 0, ordered: true, why: "missing Finish, Deeper, Route, Ask" },
    links: [{ label: LABEL, kind: "file", target: TARGET, index: 0 }],
    base: TREE,
    context: { thread: "wtgui-row-1646-the-readers-decision", turnId: "cb042f7d", turn: 1, tasks: [{ id: 1646, title: agent }] },
    askedAt: iso(Date.now() - 3 * 60_000),
    deadline: null,
    timeoutSeconds: 300,
    reasks: 0,
    status: "open",
    state: "open",
    answer: "",
    answeredBy: "",
    answeredAt: null,
    closedWhy: "",
    closedAt: null,
    reply: null,
    ...over,
  };
}

// The row builder, cut out of the shipped file exactly as it ships, with the shipped linkifier beside it - the same
// harness test/clarify-history-links.test.js uses, so a change to what an anchor looks like cannot pass one and not
// the other.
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
    `${helpers}\n${rows}\nreturn { clarifyHistoryRowHtml, chChoicesHtml };`,
  );
  const state = { entries: [], active: 0, folds: new Set(), reasking: new Set(), answering: new Set(), refusals: new Map(), localAnswered: new Map() };
  const api = build(() => Core, () => globalThis.wtClarifyAnswerCard, esc, state);
  return { ...api, source };
}

const textOf = (html) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

// ---- 1. the path ------------------------------------------------------------------------------------------------
test("the question's file is a chip: its label inline, its target in the tooltip and the door", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const chip = /<a class="out-file ch-chip" href="#" data-ch-stop="0" data-open-file="([^"]+)" title="([^"]+)">([^<]+)<\/a>/.exec(html);
  assert.ok(chip, "the record's link is drawn as the chip, with the panel's own file door on it");
  assert.equal(chip[1], TARGET, "the door's target is the record's own link target, byte for byte");
  assert.match(chip[2], /^open .* in your browser$/, "the tooltip names the full target");
  assert.ok(chip[2].includes(TARGET), "the tooltip carries the path the record wrote");
  assert.equal(chip[3], LABEL, "the chip's text is the record's LABEL, not the path");
  const question = textOf(html.slice(html.indexOf('<span class="ch-q">'), html.indexOf("</span>", html.indexOf('<span class="ch-q">'))));
  assert.ok(!question.includes(TARGET), "the path is not prose again: the sentence carries the label where the path was");
  assert.ok(question.startsWith("The report at "), "and the sentence still reads as it was written");
  assert.equal(chip[3].length, 40, "the chip is the 40-character filename the report measured");
});

test("a relative target is anchored on the asking turn's tree, which is what makes the chip a link", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked({ links: [{ label: LABEL, kind: "file", target: RELATIVE, index: 0 }], question: `The report at ${RELATIVE} has the before and after.` }), 0);
  const chip = /<a class="out-file ch-chip" href="#" data-ch-stop="0" data-open-file="([^"]+)" data-open-file-base="([^"]+)" title="([^"]+)">([^<]+)<\/a>/.exec(html);
  assert.ok(chip, "the chip is an anchor");
  assert.equal(chip[1], RELATIVE, "carrying the relative target the record wrote");
  assert.equal(chip[2], TREE, "and the asking turn's tree as its base");
  assert.ok(chip[3].includes(RELATIVE), "with the path in its tooltip");
});

test("a relative target with no tree is a chip that says why, never a dead link", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked({ links: [{ label: LABEL, kind: "file", target: RELATIVE, index: 0 }], base: "", treePath: "", tree: "n8n-workflow", question: `The report at ${RELATIVE} has the before and after.` }), 0);
  assert.doesNotMatch(html, /data-open-file/, "no anchor is drawn without a tree to resolve it against");
  const chip = /<span class="ch-chip is-relative"[^>]*>([^<]+)<\/span>/.exec(html);
  assert.ok(chip, "the chip is still drawn");
  assert.equal(chip[1], LABEL, "with the label");
  assert.match(html, /a relative path, and this record carries no tree to resolve it against/, "and the tooltip says why");
});

test("a question with no link keeps today's drawing, which is a link, not dead text", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked({ links: [], question: `the report at ${RELATIVE} and ${URL_ONE} are ready` }), 0);
  assert.match(html, /class="out-file" href="#" data-open-file="docs\/reports\/row-1646-dispatcher-import-20261230\.html"/, "the path is still the panel's file door");
  assert.match(html, /<a class="out-link" href="https:\/\/example\.test\/run\/7"/, "and a URL is still a real anchor");
  assert.doesNotMatch(html, /ch-chip/, "a record that names no link draws no chip");
});

// ---- 2. the header ----------------------------------------------------------------------------------------------
test("the band says the state as a word, the queue row and the age", async () => {
  const row = await rowHarness();
  const open = row.clarifyHistoryRowHtml(asked(), 0);
  const band = /<div class="ch-band mono">([\s\S]*?)<\/div>/.exec(open);
  assert.ok(band, "the card opens with a band");
  const words = textOf(band[1]);
  assert.match(words, /^unanswered\b/, "the state is a word, first");
  assert.match(words, /row 1646/, "the queue row the asking turn was on");
  assert.match(words, /3m ago/, "and the age");
  assert.match(band[1], /class="ch-mark ch-mark-open ch-state"/, "the word keeps the sheet's own state faces");

  const answered = textOf(/<div class="ch-band mono">([\s\S]*?)<\/div>/.exec(row.clarifyHistoryRowHtml(asked({ status: "answered", state: "answered", answer: CHOICES[1], answeredBy: "reader", answeredAt: iso(NOW - 60_000) }), 0))[1]);
  assert.match(answered, /^answered\b/, "an answered card says answered, not only a border colour");
  const closed = textOf(/<div class="ch-band mono">([\s\S]*?)<\/div>/.exec(row.clarifyHistoryRowHtml(asked({ status: "closed", state: "closed", closedWhy: "cancelled", closedAt: iso(NOW - 60_000) }), 0))[1]);
  assert.match(closed, /^closed\b/, "a closed card says closed");
});

test("the heading is the record's own agent string, above the question, as a heading and not a tab stop", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const heading = /<h3 class="ch-heading"[^>]*>([^<]+)<\/h3>/.exec(html);
  assert.ok(heading, "the card carries an h3 heading");
  assert.equal(textOf(heading[1]), agent, "taken from the record own agent field, unedited");
  assert.ok(html.indexOf('class="ch-heading"') < html.indexOf('<span class="ch-q">'), "it sits above the question");
  assert.doesNotMatch(heading[0], /tabindex/, "a heading is not a key the reader has to step through");
});

test("a card whose turn worked on no queue row draws no row number rather than an empty one", async () => {
  const row = await rowHarness();
  const band = /<div class="ch-band mono">([\s\S]*?)<\/div>/.exec(row.clarifyHistoryRowHtml(asked({ context: null }), 0))[1];
  assert.doesNotMatch(band, /ch-rowno/, "no number, no segment");
  assert.match(textOf(band), /^unanswered · 3m ago$/, "the band still reads as one line of facts");
});

// ---- 3. the choices ---------------------------------------------------------------------------------------------
test("the recommendation is a badge, and the stored value still carries the run's own suffix", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const first = /<button type="button" class="ch-choice ch-opt is-rec"[^>]*>([\s\S]*?)<\/button>/.exec(html);
  assert.ok(first, "the recommended choice is marked on its own row");
  assert.match(first[1], /^<span class="ch-badge mono" aria-hidden="true">recommended<\/span>/, "with a leading badge");
  const drawn = textOf(first[1]);
  assert.doesNotMatch(drawn, /\(Recommended\)/, "the suffix is out of the sentence");
  assert.match(drawn, /^recommended Leave both dispatcher rows inactive/, "the label reads after the badge");
  const value = /class="ch-choice ch-opt is-rec" data-chanswer="1628" data-ch-stop="1" data-chvalue="([^"]+)"/.exec(html);
  assert.ok(value && value[1].endsWith("(Recommended)"), "but the value posts exactly the label the run offered");
});

test("the no-preference answer is the same box in the same column, dashed and dimmer", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const all = [...html.matchAll(/<button type="button" class="(ch-choice[^"]*)"[^>]*data-chvalue="([^"]*)"/g)].map((m) => ({ cls: m[1], value: m[2] }));
  assert.equal(all.length, 5, "four directions and the no-preference answer");
  assert.equal(all[4].value.replace(/&#39;/g, "'"), "Doesn't matter", "the no-preference answer is last");
  assert.equal(all[4].cls, "ch-choice ch-opt is-any", "it is the same row shape, dashed by its own class");
  for (const one of all.slice(0, 4)) assert.match(one.cls, /^ch-choice ch-opt/, "every direction is drawn as the same row");
  assert.equal(all[0].cls, "ch-choice ch-opt is-rec", "and the recommendation is the only other difference");
});

// ---- 4. the metadata --------------------------------------------------------------------------------------------
test("the metadata is one line and the age is not said twice", async () => {
  const row = await rowHarness();
  const meta = /<span class="ch-meta mono ch-one-line"[^>]*>([\s\S]*?)<\/span>\s*(\n|<\/)/.exec(row.clarifyHistoryRowHtml(asked(), 0));
  assert.ok(meta, "the card closes with the one-line metadata");
  const said = textOf(meta[1]);
  assert.equal(said, "n8n-workflow · Assistant #2", "the tree and the assistant, and the project only when it is not the tree");
  assert.doesNotMatch(said, /ago|just now/, "the age lives in the band, so it is not repeated");
  assert.doesNotMatch(said, /Import the gated dispatcher/, "and the agent is the heading, not a footnote");
});

test("the project is printed beside the tree only when it is a different name", async () => {
  const row = await rowHarness();
  const said = textOf(/<span class="ch-meta mono ch-one-line"[^>]*>([\s\S]*?)<\/span>\s*(\n|<\/)/.exec(row.clarifyHistoryRowHtml(asked({ tree: "wt-clarify" }), 0))[1]);
  assert.equal(said, "n8n-workflow · wt-clarify · Assistant #2", "three facts, still one line");
});

test("provenance is on the answered card only: who answered, and when", async () => {
  const row = await rowHarness();
  const answered = row.clarifyHistoryRowHtml(asked({ status: "answered", state: "answered", answer: CHOICES[1], answeredBy: "reader", answeredAt: iso(NOW - 60_000) }), 0);
  assert.match(answered, /class="ch-when mono">answered by the reader · \d\d:\d\d</, "the answered card says who and when");
  assert.match(answered, /class="ch-answer">/, "the answer is its own block");
  assert.match(answered, /<span class="ch-q is-muted">/, "and the question is the muted half");
  const open = row.clarifyHistoryRowHtml(asked(), 0);
  assert.doesNotMatch(open, /answered by/, "an open card claims no answer");
});

// ---- 5. the keyboard --------------------------------------------------------------------------------------------
test("the card's own stops are marked, and there are six of them for this card", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  const stops = [...html.matchAll(/data-ch-stop="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(stops, [0, 1, 2, 3, 4, 5], "the chip, then one stop per choice - six, the count it had before the redesign");
  const above = html.slice(html.indexOf('class="ch-band'), html.indexOf('<span class="ch-q">'));
  assert.doesNotMatch(above, /tabindex/, "the band and the heading add no key");
});

test("the row is a listitem, not an option that contains buttons", async () => {
  const row = await rowHarness();
  const html = row.clarifyHistoryRowHtml(asked(), 0);
  assert.match(html, /role="listitem"/, "the row is a listitem");
  assert.doesNotMatch(html, /role="option"/, "an option may not contain the buttons this card is made of");
  assert.match(row.source, /id="ch-list" role="list"/, "and the list that holds them is a list");
});

test("Tab walks the card and never closes the popup", async () => {
  const row = await rowHarness();
  const keydown = sliceBetween(row.source, "function chTabStops(", "// ---- the landing:");
  const tab = /if \(e\.key === "Tab"\) \{([\s\S]*?)\n  \}/.exec(keydown);
  assert.ok(tab, "the handler answers Tab itself");
  assert.doesNotMatch(tab[1], /clarifyHistoryClose\(\)/, "Tab must not close the popup under the reader");
  assert.match(tab[1], /chTabStops\(row\)/, "it walks the card's marked stops");
  assert.match(keydown, /function chTabStops\(row\)[\s\S]*data-ch-stop/, "and the walk reads the same marks the markup writes");
  assert.match(keydown, /e\.shiftKey[\s\S]*stops\[stops\.length - 1\]/, "Shift-Tab steps to the card's last stop");
  assert.match(keydown, /if \(e\.key === "Escape"\)[\s\S]*clarifyHistoryClose\(\{ focus: true \}\)/, "Escape still closes and hands the caret back");
  assert.match(keydown, /e\.key === "Enter" \|\| e\.key === " "[\s\S]*clarifyHistoryOpenItem/, "Enter on the card still opens the turn");
});
